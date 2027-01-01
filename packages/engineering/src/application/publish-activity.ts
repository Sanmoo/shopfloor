import type { NativeAnswers } from "@factory/execution/api/native-answers";
import type { PublishActivity } from "@factory/execution/api/publish-activity";
import type { ActivityRef } from "@factory/execution/api/types";
import {
  type Answer,
  answerTo,
  idIn,
  isGoingOn,
  newPublication,
  nextLook,
  objectOf,
  type Publication,
  publicationId,
  requested,
  told,
} from "../domain/publication.ts";
import type { createAdvance } from "./advance.ts";
import type { ChangeRepository, PublicationRepository } from "./ports.ts";
import type { createSettle } from "./settle.ts";

/** What Execution asks to publish, which the work loop sends. Nobody who asks waits for GitHub: Execution is told each answer that changes. */
export function createPublishActivity(deps: {
  readonly publications: Pick<PublicationRepository, "find" | "create" | "update" | "goingOn">;
  readonly changes: Pick<ChangeRepository, "find">;
  readonly settle: ReturnType<typeof createSettle>;
  readonly advance: ReturnType<typeof createAdvance>;
  readonly nativeAnswers: NativeAnswers;
  readonly now: () => string;
  readonly wake: (object: string) => void;
}) {
  const { publications, changes, settle, advance, nativeAnswers, now, wake } = deps;

  function record(
    { unit, run, position, ...asked }: Parameters<PublishActivity["request"]>[0],
    id: string,
  ): Publication {
    const known = publications.find(id);
    const change = changes.find(unit);
    if (!change) throw new Error(`the unit ${unit} does not exist`);
    const { branch } = change;
    const { tip, linked } = settle(unit);
    if (asked.version !== null && !linked && (asked.title === null || asked.body === null))
      throw new Error(`${id} has no title or no body, and there is no pull request yet`);
    const published = linked && tip === asked.version ? { branch, pullRequest: linked } : null;
    if (known === undefined) {
      const publication = newPublication({ unit, run, position }, asked, now(), published);
      publications.create(publication);
      return publication;
    }
    const next = requested(known, asked, now(), published);
    if (next !== known) publications.update(id, () => next);
    return next;
  }

  /** One at a time, in order. Execution ignores one that it already knows. */
  async function inform(id: string): Promise<void> {
    const { unit, run, position, untold } = publications.find(id)!;
    // After a fall, nobody else would take to the pull request of the unit what this answer says. First, because Execution may not answer.
    settle(unit);
    await nativeAnswers.published({ unit, run, position, ...untold[0]! });
    publications.update(id, told);
  }

  return {
    async request(request: Parameters<PublishActivity["request"]>[0]): Promise<Answer> {
      const id = publicationId(request);
      const publication = record(request, id);
      wake(objectOf(id));
      return answerTo(publication, request.attempt)!;
    },

    async state(activity: ActivityRef): Promise<Answer | { readonly kind: "unknown" }> {
      const publication = publications.find(publicationId(activity));
      return (publication && answerTo(publication, activity.attempt)) ?? { kind: "unknown" };
    },

    isOf: (object: string) => idIn(object) !== null,
    objects: () => publications.goingOn().map(objectOf),

    plan(object: string, instant: Temporal.Instant) {
      const id = idIn(object)!;
      const publication = publications.find(id)!;
      const { asked, pullRequest, untold, isToCheck } = publication;
      const answers = untold.slice(0, 1).map(({ answer }) => ({
        name: "inform",
        mark: String(answer.number),
        run: () => inform(id),
      }));
      const look = (place: number | null) => ({
        name: "advance",
        mark: `${pullRequest ? "pull-request" : "branch"}/${asked.request}/${place ?? "check"}`,
        run: (signal: AbortSignal) => advance(id, place, signal),
      });
      if (isToCheck) return { due: [...answers, look(null)] };
      if (!isGoingOn(publication)) return { due: answers };
      const next = nextLook(publication, instant);
      if ("at" in next) return { due: answers, next: next.at };
      return { due: [...answers, look(next.place)] };
    },
  };
}
