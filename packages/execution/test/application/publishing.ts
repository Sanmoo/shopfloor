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

/** Without an agent. It is done with the end of the process, or with the one that the requester asked for. */
export function publishing(change: Partial<Run> = publishable()): Conducted {
  const engine = conducting(() => [], change);
  const { run, orders } = engine;
  return { ...engine, isDone: () => run().end !== null || orders.has("ended") };
}
