import type { OperatingCondition } from "@factory/administration/api/operating-condition";
import type { PollingCadence } from "@factory/administration/api/polling-cadence";
import type { PullRequestActs } from "../api/pull-request-acts.ts";
import type { Change } from "../domain/change.ts";
import {
  type Around,
  attempted,
  bodyFor,
  type Comment,
  confirmed,
  endedWith,
  informed,
  isDue,
  isToRest,
  looked,
  nextLook,
  nextWrite,
  noComment,
  objectOf,
  refused,
  rested,
  seen,
  stepped,
  unitIn,
  unread,
  unsent,
} from "../domain/comment.ts";
import { noPullRequest } from "../domain/own-pull-request.ts";
import type {
  ChangeRepository,
  CodeHost,
  CommentRepository,
  OwnPullRequestRepository,
  PublicationRepository,
} from "./ports.ts";

type Waited = { readonly waitSeconds: number } | undefined;
/** While the Installation stops, or GitHub limits the calls: who asks again before that gets the same answer, and nothing leaves. */
const aMinute = { waitSeconds: 60 };
/** GitHub may still answer the look and limit the writing, for up to an hour: each try costs one look. */
const tenMinutes = { waitSeconds: 600 };

/** Keeps in the pull request of each unit one comment, with what there is to say. */
export function createComment(deps: {
  readonly changes: Pick<ChangeRepository, "read">;
  readonly publications: Pick<PublicationRepository, "readOfUnit">;
  readonly pullRequests: Pick<OwnPullRequestRepository, "read">;
  readonly comments: Omit<CommentRepository, "damaged">;
  readonly codeHost: Pick<CodeHost, "readComment" | "writeComment">;
  readonly operatingCondition: OperatingCondition;
  readonly pollingCadence: PollingCadence;
  /** 12 of `[a-z0-9]`. */
  readonly newMarker: () => string;
  readonly now: () => string;
  readonly wake: (object: string) => void;
}) {
  const { changes, publications, pullRequests, comments, codeHost, now, wake } = deps;

  /** All read at once. null: one of them is damaged, or nobody registered the unit. */
  function aroundOf(
    unit: string,
  ): (Around & { readonly change: Change; readonly comment: Comment }) | null {
    const change = changes.read(unit);
    const ofUnit = publications.readOfUnit(unit);
    const own = pullRequests.read(unit) ?? noPullRequest;
    const comment = comments.read(unit) ?? noComment;
    const isBroken = ofUnit === "damaged" || own === "damaged" || comment === "damaged";
    if (change === undefined || change === "damaged" || isBroken) return null;
    return { change, own, publications: ofUnit, comment };
  }
  const isWithheld = async (act: "notify" | "reconcile") =>
    (await deps.operatingCondition.check({ act })).kind === "withheld";

  function keep(unit: string, comment: Comment): undefined {
    comments.save(unit, comment);
  }
  /** What others did meanwhile, as another block, is there. */
  const commentNow = (unit: string) => comments.find(unit) ?? noComment;

  /** How long a new text waits, so that the ones of the same time go together. */
  async function tooSoon(comment: Comment): Promise<Waited> {
    const cadence = await deps.pollingCadence.current();
    const instant = now();
    const next = nextWrite(
      comment,
      cadence.kind === "configured" ? cadence.seconds : null,
      instant,
    );
    if (next === null) return undefined;
    const missing = Temporal.Instant.from(instant).until(next).total("seconds");
    // Not all of it at once: this wait stops while the machine sleeps.
    return { waitSeconds: Math.min(60, missing) };
  }

  async function send(unit: string, name: string, signal: AbortSignal): Promise<Waited> {
    const { change, comment, own } = aroundOf(unit)!;
    const { id: marker, linked } = comment;
    const id = marker ?? deps.newMarker();
    const at = now();
    /** From the records, as they are at that moment. */
    const bodyNow = () => {
      const around = aroundOf(unit)!;
      return bodyFor(unit, id, around.comment, around, at);
    };
    const body = bodyNow();
    if (body === null) return keep(unit, looked(comment));
    let wait: Waited = { waitSeconds: 1 };
    const sent = await codeHost.writeComment({
      repository: { number: change.identity!.number, name },
      pullRequest: own.linked!.number,
      comment: linked && linked.number,
      body,
      async confirm() {
        if (await isWithheld("notify")) {
          wait = aMinute;
          return false;
        }
        // No `await` from here on. Another text came: that is the one to send.
        if (bodyNow() !== body) return false;
        comments.save(unit, attempted(commentNow(unit), id, body, at));
        return true;
      },
      signal,
    });
    const current = commentNow(unit);
    switch (sent.kind) {
      case "written":
        return keep(unit, confirmed(current, sent.written));
      case "uncertain":
        return keep(unit, stepped(current, now()));
      case "refused":
        return keep(unit, refused(current, now()));
      case "not-sent":
        return keep(unit, stepped(unsent(current), now()));
      case "limited":
        comments.save(unit, unsent(current));
        return tenMinutes;
      case "withheld":
        return wait;
    }
  }

  async function write(unit: string, signal: AbortSignal): Promise<Waited> {
    const { change, own, comment } = aroundOf(unit)!;
    const isReconciling = comment.sending !== null;
    const wait = await tooSoon(comment);
    if (wait) return wait;
    if (await isWithheld(isReconciling ? "reconcile" : "notify")) return aMinute;
    const answer = await codeHost.readComment({
      repository: change.identity!,
      unit,
      pullRequest: own.linked!.node,
      comment: comment.linked && comment.linked.node,
      purpose: isReconciling ? "reconciliation" : "verification",
      signal,
    });
    // What a stop cut is not a failure.
    if (signal.aborted) return undefined;
    if (answer.kind === "limited") return aMinute;
    const current = commentNow(unit);
    if (answer.kind !== "read") return keep(unit, unread(current, now()));
    const look = seen(current, answer, now());
    comments.save(unit, look.comment);
    return look.mayWrite ? await send(unit, answer.name, signal) : undefined;
  }

  const informWorkBlock: PullRequestActs["informWorkBlock"] = async ({ unit, ...block }) => {
    const around = aroundOf(unit);
    if (around === null) throw new Error(`the unit ${unit} does not exist, or cannot be read`);
    const { kind, comment } = informed(around.comment, around, block);
    if (kind === "recorded") {
      comments.save(unit, comment);
      wake(objectOf(unit));
    }
    return { kind };
  };

  return {
    acts: { informWorkBlock },
    /** Before the unit ends, in the same moment. The end of one that cannot be read is recorded all the same, and its comment stays as it is. */
    keepEnd(unit: string): void {
      const around = aroundOf(unit);
      if (around?.change.endedAt === null) comments.save(unit, endedWith(around.comment, around));
    },
    isOf: (object: string) => unitIn(object) !== null,
    objects: () => comments.unsettled().map(objectOf),
    plan(object: string) {
      const unit = unitIn(object)!;
      const around = aroundOf(unit);
      if (around === null) return { due: [] };
      const { comment } = around;
      if (!isDue(unit, comment, around)) {
        const rest = { name: "rest", mark: String(around.own.linked!.merge?.outcome), run };
        async function run() {
          comments.save(unit, rested(commentNow(unit), aroundOf(unit)!));
        }
        return { due: isToRest(comment, around) ? [rest] : [] };
      }
      const next = nextLook(comment, now());
      if (next !== null) return { due: [], next: Temporal.Instant.from(next) };
      const { writes, steps, isToCheck } = comment;
      const mark = `${writes}/${steps}${isToCheck ? "/check" : ""}`;
      return {
        due: [{ name: "write", mark, run: (signal: AbortSignal) => write(unit, signal) }],
      };
    },
  };
}
