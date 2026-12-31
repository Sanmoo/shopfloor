import type { WorkAuthorization } from "@factory/engineering/api/work-authorization";
import type { AdvanceAuthorization } from "@factory/execution/api/advance-authorization";
import { type Answer, answerTo } from "../domain/work/authorization.ts";
import type { CycleRecords, TicketRepository, WorkRepository } from "./ports.ts";
import { standingOf } from "./standing.ts";

/** Both answers come from what is recorded here, and from the ticket itself: a withdrawal holds before the Work takes it on. */
export function createRunAuthorization(deps: {
  readonly tickets: TicketRepository;
  readonly records: CycleRecords;
  readonly works: WorkRepository;
}): {
  readonly advanceAuthorization: AdvanceAuthorization;
  readonly workAuthorization: WorkAuthorization;
} {
  function answer(unit: string, run: string): Answer {
    const work = deps.works.find(unit);
    if (work === undefined) throw new Error(`there was never a Work ${unit}`);
    if (work === "damaged") return { kind: "inconclusive" };
    return answerTo(run, work, standingOf(deps, unit, work));
  }
  return {
    advanceAuthorization: { check: async ({ unit, run }) => answer(unit, run) },
    workAuthorization: {
      async forRunEffect({ unit, run }) {
        const found = answer(unit, run);
        return found.kind === "no" ? { kind: "no", reason: found.reason.text } : found;
      },
    },
  };
}
