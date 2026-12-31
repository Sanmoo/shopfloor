import { controlled, type Work } from "../domain/work/work.ts";
import type { CycleRecords, TicketRepository, WorkRepository } from "./ports.ts";
import { standingOf } from "./standing.ts";

/** What makes a Work stop, with nothing but what is recorded here: a defect in another module does not keep an agent going. */
export function createControl(deps: {
  readonly tickets: TicketRepository;
  readonly records: CycleRecords;
  readonly works: WorkRepository;
  readonly now: () => string;
}) {
  const { works } = deps;

  /** Throws if the ticket cannot be read: the work loop tells, and only this Work waits. */
  function decide(unit: string, work: Work): Work {
    // From here on the ticket has no say, and may even have another unit.
    if (work.status !== "active") return work;
    const standing = standingOf(deps, unit, work);
    if (standing === null)
      throw new Error(`the ticket ${work.ticket} of the Work ${unit} cannot be read`);
    return controlled(work, standing, deps.now());
  }

  return {
    /** What is still to be recorded, or null. The same answer means that nothing advanced. */
    pending(unit: string): string | null {
      const work = works.find(unit);
      if (work === undefined || work === "damaged")
        throw new Error(`the Work ${unit} cannot be read`);
      const next = decide(unit, work);
      const { status, restrictions } = next;
      return next === work ? null : [status, ...restrictions.map(({ code }) => code)].join();
    },
    /** Decides again, with what is recorded when it runs. */
    run: (unit: string): void => works.update(unit, (work) => decide(unit, work)),
  };
}
