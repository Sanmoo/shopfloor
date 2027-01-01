import type { OperatingCondition } from "@factory/administration/api/operating-condition";
import { blockText } from "../domain/texts/block.ts";
import { shownIn } from "../domain/ticket/notices.ts";
import type { Ticket } from "../domain/ticket/ticket.ts";
import { answerTo } from "../domain/work/authorization.ts";
import type { Answer, WorkAct } from "../domain/commands/given.ts";
import { answerIn, obeyed } from "../domain/work/commands.ts";
import { checkingAgain, passedStops } from "../domain/work/passing.ts";
import { settled } from "../domain/work/due.ts";
import { shownAs } from "../domain/work/status.ts";
import { concluded } from "../domain/work/outcome.ts";
import { controlled, showing, type Work } from "../domain/work/work.ts";
import type { CycleRecords, TicketRepository, WorkRepository } from "./ports.ts";
import { standingOf } from "./standing.ts";
import { changeWork, readWork } from "./work-record.ts";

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
  function heard(unit: string, work: Work, now: string) {
    // From here on the ticket has no say, and may even have another unit.
    if (work.status !== "active") return { followed: work, notices: [] };
    const standing = standingOf(deps, unit, work);
    if (standing === null)
      throw new Error(`the ticket ${work.ticket} of the Work ${unit} cannot be read`);
    return { followed: controlled(work, standing, now), notices: standing.notices };
  }
  const follow = (unit: string, work: Work, now: string): Work => heard(unit, work, now).followed;

  /** What the team reads goes along: who makes a Work stop does not wait for another module to say so. */
  function decide(unit: string, work: Work): Work {
    const now = deps.now();
    const { followed, notices } = heard(unit, work, now);
    return withBlock(shownAs(concluded(settled(followed, notices), now), notices, now));
  }

  /** With what the comment of its pull request has to say. Also of one that ended, when somebody merges it after that. */
  function withBlock(work: Work): Work {
    const { registration, cycle, shown: state, status } = work;
    const ticket = registration === "done" ? deps.tickets.find(work.ticket) : undefined;
    if (typeof ticket !== "object") return work;
    const notices = status === "active" ? shownIn(ticket) : [];
    return showing(work, blockText({ ticket: ticket.page.reference, cycle, state, notices }));
  }

  function isAuthorized(unit: string, work: Work): boolean {
    const { currentRun } = work;
    if (currentRun === null) return false;
    return answerTo(currentRun.run, work, standingOf(deps, unit, work)).kind === "yes";
  }

  return {
    heard,
    follow,
    decide,
    withBlock,
    /** With all of it taken on, and recorded. Who begins something asks for this, and then waits for nothing. */
    settle(unit: string): Work {
      changeWork(works, unit, (work) => decide(unit, work));
      return readWork(works, unit);
    },
    /** What is still to be done, or null. The same answer means that nothing advanced. */
    pending(
      unit: string,
      work: Work,
    ): { readonly name: "control" | "check-again"; readonly mark: string } | null {
      const next = decide(unit, work);
      if (next !== work) {
        const { status, restrictions, seeks, shown, debts } = next;
        const codes = restrictions.map(({ code }) => code);
        // What is owed has another number each time: only the block may change, more than once.
        const mark = [status, ...codes, seeks, shown.code, debts.last].join();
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
    /** A person asks for it. It is decided with what the ticket says now, and not with what the Work took on before. `ticket`: where it was given. */
    obey(
      unit: string,
      command: { readonly id: string; readonly act: WorkAct },
      ticket: Ticket,
    ): Answer {
      const now = deps.now();
      const settle = (work: Work) => decide(unit, work);
      changeWork(works, unit, (work) => {
        if (answerIn(work, command.id)) return work;
        // Of the Epoch of the command: Engineering wants it in the identity of what it is asked for.
        const newId = () => `${Number.parseInt(command.id, 10)}-${deps.newId()}`;
        return obeyed(follow(unit, work, now), command, { ticket, now, settle, newId });
      });
      return answerIn(readWork(works, unit), command.id)!;
    },
    /** What a person who asked for it now would hear. Nothing is recorded, and nobody is asked for anything. */
    foresee(unit: string, work: Work, act: WorkAct, ticket: Ticket): Answer {
      const now = deps.now();
      const settle = (next: Work) => decide(unit, next);
      const around = { ticket, now, settle, newId: () => "" };
      return answerIn(obeyed(follow(unit, work, now), { id: "", act }, around), "")!;
    },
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
