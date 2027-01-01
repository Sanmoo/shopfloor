import type { OperatingCondition } from "@factory/administration/api/operating-condition";
import { answerTo } from "../domain/work/authorization.ts";
import { checkingAgain, passedStops } from "../domain/work/passing.ts";
import { shownAs } from "../domain/work/status.ts";
import { controlled, type Work } from "../domain/work/work.ts";
import type { CycleRecords, TicketRepository, WorkRepository } from "./ports.ts";
import { openNotices, standingOf } from "./standing.ts";

/** What makes a Work stop, with nothing but what is recorded here: a defect in another module does not keep an agent going. And what lets a stop go on without the team. */
export function createControl(deps: {
  readonly tickets: TicketRepository;
  readonly records: CycleRecords;
  readonly works: WorkRepository;
  readonly operatingCondition: OperatingCondition;
  readonly newId: () => string;
  readonly now: () => string;
}) {
  const { works } = deps;

  /** Throws if the ticket cannot be read: the work loop tells, and only this Work waits. */
  function follow(unit: string, work: Work, now: string): Work {
    // From here on the ticket has no say, and may even have another unit.
    if (work.status !== "active") return work;
    const standing = standingOf(deps, unit, work);
    if (standing === null)
      throw new Error(`the ticket ${work.ticket} of the Work ${unit} cannot be read`);
    return controlled(work, standing, now);
  }

  /** What the team reads goes along: who makes a Work stop does not wait for another module to say so. */
  function decide(unit: string, work: Work): Work {
    const now = deps.now();
    return shownAs(follow(unit, work, now), openNotices, now);
  }

  function isAuthorized(unit: string, work: Work): boolean {
    const { currentRun } = work;
    if (currentRun === null) return false;
    return answerTo(currentRun.run, work, standingOf(deps, unit, work)).kind === "yes";
  }

  return {
    follow,
    /** What is still to be done, or null. The same answer means that nothing advanced. */
    pending(
      unit: string,
      work: Work,
    ): { readonly name: "control" | "check-again"; readonly mark: string } | null {
      const next = decide(unit, work);
      if (next !== work) {
        const { status, restrictions, shown } = next;
        const mark = [status, ...restrictions.map(({ code }) => code), shown.code].join();
        return { name: "control", mark };
      }
      // Almost no Work has a stop that waits for this, and each look asks all of them: the ticket is read again only for the ones that do.
      if (passedStops(work, { isAuthorized: true, mayAct: true }).length === 0) return null;
      // Only who does it may ask whether the Installation lets it.
      const passed = passedStops(work, { isAuthorized: isAuthorized(unit, work), mayAct: true });
      return passed.length > 0 ? { name: "check-again", mark: passed.join() } : null;
    },
    /** Decides again, with what is recorded when it runs. */
    run: (unit: string): void => works.update(unit, (work) => decide(unit, work)),
    /** Answers for how long to wait while the Installation is stopping. */
    checkAgain: async (unit: string): Promise<{ readonly waitSeconds: number } | undefined> => {
      const { kind } = await deps.operatingCondition.check({ act: "effect" });
      const mayAct = kind === "allowed";
      works.update(unit, (work) =>
        checkingAgain(work, { isAuthorized: isAuthorized(unit, work), mayAct }, deps.newId),
      );
      return mayAct ? undefined : { waitSeconds: 60 };
    },
  };
}
