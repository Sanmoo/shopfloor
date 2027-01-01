import type { Epoch } from "@factory/administration/api/epoch";
import type { OperatingCondition } from "@factory/administration/api/operating-condition";
import type { ChangeActs } from "../api/change-acts.ts";
import type { PullRequestIntegration } from "../api/pull-request-integration.ts";
import type { Command, NotApplied } from "../api/types.ts";
import type { Episode } from "../domain/change.ts";
import {
  effectOf as commentIn,
  objectOf as commentObject,
  pendingComment,
  toCheck as commentToCheck,
} from "../domain/comment.ts";
import { isRunOver } from "../domain/ending.ts";
import { askedIn, objectOf as episodeObject, triedFor, withEpisode } from "../domain/episode.ts";
import { checked, toCheck as mergeToCheck } from "../domain/merge.ts";
import { effectOf as integrationIn, pendingMerge } from "../domain/own-pull-request.ts";
import {
  hasEffect,
  objectOf as publicationObject,
  pendingIn,
  publicationId,
  toCheck as publicationToCheck,
} from "../domain/publication.ts";
import type {
  ChangeRepository,
  CommentRepository,
  OwnPullRequestRepository,
  PublicationRepository,
  Receipt,
  Receipts,
} from "./ports.ts";
import type { createPreserve } from "./preserve.ts";
import type { createSettle } from "./settle.ts";

/** `record`: with the receipt. `object`: of the work loop, which does it. */
type Accepted = {
  readonly kind: "accepted";
  readonly object: string;
  readonly record: (receipt: Receipt) => void;
};
type Found = Omit<Accepted, "kind"> & { readonly isPending: boolean };
type Waited = { readonly waitSeconds: number } | undefined;

const episodePrefix = episodeObject("");
const integrationPrefix = "integration/";

/** What the team asks to try again. Who asks only records it, with the receipt of the command, and the work loop does it. */
export function createChangeActs(deps: {
  readonly changes: Pick<ChangeRepository, "find" | "update" | "owing">;
  readonly publications: Pick<PublicationRepository, "ofUnit" | "update">;
  readonly pullRequests: Pick<OwnPullRequestRepository, "find" | "save" | "unsettled">;
  readonly comments: Pick<CommentRepository, "find" | "save">;
  readonly receipts: Receipts;
  readonly settle: ReturnType<typeof createSettle>;
  readonly preserve: Pick<ReturnType<typeof createPreserve>, "again">;
  readonly integration: PullRequestIntegration;
  readonly epoch: Epoch;
  readonly operatingCondition: OperatingCondition;
  readonly now: () => string;
  readonly wake: (object: string) => void;
}) {
  const { changes, publications, pullRequests, comments, receipts, now } = deps;

  async function obey<Refusal extends { readonly kind: string }>(
    { id, author }: Command,
    act: string,
    input: object,
    ask: () => Accepted | Refusal,
  ): Promise<Refusal | { readonly kind: "accepted" } | NotApplied> {
    const { epoch } = await deps.epoch.current();
    // No `await` from here on: of two at the same time, the second one finds the answer of the first.
    const receipt = { id, at: now(), author, act, input };
    const known = receipts.given<Refusal | { readonly kind: "accepted" } | NotApplied>(receipt);
    if (known) return known;
    const asked = Number.parseInt(id, 10) < epoch ? ({ kind: "stale-epoch" } as const) : ask();
    if (!("record" in asked)) {
      receipts.keep(receipt, asked);
      return asked;
    }
    asked.record(receipt);
    deps.wake(asked.object);
    return { kind: "accepted" };
  }

  function tryAgain({ unit, episode: id }: { readonly unit: string; readonly episode: string }) {
    const change = changes.find(unit);
    const episode = change?.episodes.find((each) => each.id === id);
    if (!change || !episode) return { kind: "unknown-episode" } as const;
    if (!episode.isOpen) return { kind: "already-closed" } as const;
    const { sandbox } = episode;
    // Until then, only Execution knows whether an agent still works there.
    if (!isRunOver(change, sandbox)) return { kind: "run-still-open" } as const;
    return {
      kind: "accepted",
      object: episodeObject(id),
      record: (receipt: Receipt) =>
        changes.update(unit, (current) => withEpisode(current, sandbox, { askedBy: receipt.id }), {
          receipt,
        }),
    } as const;
  }

  /** null: the effect is not a comment. The same in the others. */
  function inComment(unit: string, effect: string): Found | null {
    const comment = comments.find(unit);
    if (effect !== commentIn(unit) || comment === undefined) return null;
    return {
      isPending: pendingComment(unit, comment, now()).length > 0,
      object: commentObject(unit),
      record: (receipt) => comments.save(unit, commentToCheck(comment), receipt),
    };
  }
  function inPublications(unit: string, effect: string): Found | null {
    const publication = publications.ofUnit(unit).find((each) => hasEffect(each, effect));
    if (publication === undefined) return null;
    const id = publicationId(publication);
    return {
      isPending: pendingIn(publication)?.effect === effect,
      object: publicationObject(id),
      record: (receipt) => publications.update(id, publicationToCheck, receipt),
    };
  }
  function inMerge(unit: string, effect: string): Found | null {
    const own = deps.settle(unit);
    const { linked } = own;
    if (effect !== integrationIn(unit) || !linked?.merge) return null;
    const asked = { ...own, linked: { ...linked, merge: mergeToCheck(linked.merge) } };
    return {
      isPending: pendingMerge(unit, own) !== null,
      object: `${integrationPrefix}${unit}`,
      record: (receipt) => pullRequests.save(unit, asked, receipt),
    };
  }
  function check({ unit, effect }: { readonly unit: string; readonly effect: string }) {
    if (changes.find(unit) === undefined) return { kind: "unknown-effect" } as const;
    const found = inPublications(unit, effect) ?? inComment(unit, effect) ?? inMerge(unit, effect);
    if (found === null) return { kind: "unknown-effect" } as const;
    const { isPending, ...asked } = found;
    return isPending
      ? ({ kind: "accepted", ...asked } as const)
      : ({ kind: "already-settled" } as const);
  }

  const acts: ChangeActs = {
    preserveAgain: ({ command, ...input }) =>
      obey(command, "preserve-again", input, () => tryAgain(input)),
    checkAgain: ({ command, ...input }) => obey(command, "check-again", input, () => check(input)),
  };

  const episodes = () =>
    changes
      .owing()
      .flatMap(({ unit, change }) => askedIn(change).map((episode) => ({ unit, episode })));
  /** After a fall between the two, the work is looked for once more, and nothing else happens. */
  async function preserve(unit: string, episode: Episode): Promise<Waited> {
    await deps.preserve.again(unit, episode.sandbox);
    changes.update(unit, (current) => triedFor(current, episode));
    return undefined;
  }

  const mergeOf = (unit: string) => pullRequests.find(unit)!.linked!.merge!;
  async function read(unit: string, signal: AbortSignal): Promise<Waited> {
    const { kind } = await deps.operatingCondition.check({ act: "observe" });
    if (kind === "withheld") return { waitSeconds: 60 };
    await deps.integration.read({ units: [unit] });
    // The stop cut it: the next start reads again.
    if (signal.aborted) return undefined;
    const own = pullRequests.find(unit)!;
    const merge = checked(mergeOf(unit), now());
    pullRequests.save(unit, { ...own, linked: { ...own.linked!, merge } });
    return undefined;
  }

  return {
    acts,
    isOf: (object: string) =>
      object.startsWith(episodePrefix) || object.startsWith(integrationPrefix),
    objects: () => [
      ...episodes().map(({ episode }) => episodeObject(episode.id)),
      ...pullRequests
        .unsettled()
        .filter((unit) => mergeOf(unit).isToCheck)
        .map((unit) => `${integrationPrefix}${unit}`),
    ],
    /** Of one of `objects`, in the same look. */
    plan(object: string) {
      if (object.startsWith(integrationPrefix)) {
        const unit = object.slice(integrationPrefix.length);
        const run = (signal: AbortSignal) => read(unit, signal);
        return { due: [{ name: "check", mark: String(mergeOf(unit).checkedAt), run }] };
      }
      const { unit, episode } = episodes().find(
        ({ episode: { id } }) => object === episodeObject(id),
      )!;
      const run = () => preserve(unit, episode);
      return { due: [{ name: "preserve-again", mark: episode.askedBy!, run }] };
    },
  };
}
