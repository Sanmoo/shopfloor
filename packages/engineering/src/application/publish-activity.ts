import type { PublishActivity } from "@factory/execution/api/publish-activity";
import type { ActivityRef } from "@factory/execution/api/types";
import {
  type Answer,
  answerTo,
  idIn,
  newPublication,
  nextLook,
  objectOf,
  type Publication,
  publicationId,
  requested,
} from "../domain/publication.ts";
import type { ChangeRepository, PublicationRepository } from "./ports.ts";
import type { createSendBranch } from "./send-branch.ts";

/** What Execution asks to publish, which the work loop sends. Nobody who asks waits for GitHub. */
export function createPublishActivity(deps: {
  readonly publications: Omit<PublicationRepository, "damaged">;
  readonly changes: Pick<ChangeRepository, "find">;
  readonly sendBranch: ReturnType<typeof createSendBranch>;
  readonly now: () => string;
  readonly wake: (object: string) => void;
}) {
  const { publications, changes, sendBranch, now, wake } = deps;

  function record(
    { unit, run, position, ...asked }: Parameters<PublishActivity["request"]>[0],
    id: string,
  ): Publication {
    const known = publications.find(id);
    if (known === undefined) {
      if (!changes.find(unit)) throw new Error(`the unit ${unit} does not exist`);
      const publication = newPublication({ unit, run, position }, asked, now());
      publications.create(publication);
      return publication;
    }
    const next = requested(known, asked, now());
    if (next !== known) publications.update(id, () => next);
    return next;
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
      const { asked, branch } = publications.find(id)!;
      const next = nextLook(branch, instant);
      if ("at" in next) return { due: [], next: next.at };
      const { place } = next;
      const run = (signal: AbortSignal) => sendBranch(id, place, signal);
      return { due: [{ name: "advance", mark: `branch/${asked.request}/${place}`, run }] };
    },
  };
}
