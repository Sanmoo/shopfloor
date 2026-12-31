import type { Occurrence, Publication, Run } from "../../src/domain/run.ts";
import { occurrence, publication, resultWith } from "../invocation.ts";
import { type Conducted, conducting } from "./conducting.ts";

/** The version of `build` was accepted, and its publication is due. */
export const publishable = (
  change: Partial<Publication> = {},
  own: Partial<Occurrence> = {},
): Partial<Run> => ({
  occurrences: [
    occurrence({ result: resultWith(true) }),
    occurrence({
      position: "2",
      step: "publish",
      attempt: 0,
      isAttemptOpen: false,
      limits: { attempts: 3, minutes: null, costMicroUsd: null },
      publication: publication(change),
      ...own,
    }),
  ],
  decisions: [{ position: "1", case: "otherwise" }],
});

/** Without an agent. Who publishes goes on by itself, until the requester asks for the end. */
export function publishing(change: Partial<Run> = publishable()): Conducted {
  const engine = conducting(() => [], change);
  const { orders, isPublishing } = engine;
  return { ...engine, isWaitingForPublisher: () => orders.has("ended") && isPublishing() };
}
