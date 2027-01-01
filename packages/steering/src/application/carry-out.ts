import type { Epoch } from "@factory/administration/api/epoch";
import type { ChangeActs } from "@factory/engineering/api/change-acts";
import type { ChangeSituation } from "@factory/engineering/api/change-situation";
import type { PreservationRisk } from "@factory/engineering/api/preservation-risk";
import type { StopActs } from "@factory/execution/api/stop-acts";
import { stillUnreadable, tasksDone } from "../domain/texts/notice-reply.ts";
import { errandIn } from "../domain/ticket/commands.ts";
import type { Sha256 } from "../domain/work/discard.ts";
import { carriedOut, holds } from "../domain/work/errand.ts";
import type { Ask } from "./ask.ts";
import { createAskStop } from "./ask-stop.ts";
import { createDiscard } from "./discard.ts";
import { createSteps, type Place, type Waited } from "./errand-steps.ts";
import type { createEvaluate } from "./evaluate.ts";
import type { Contents, TicketRepository, WorkRepository } from "./ports.ts";
import { readTicket } from "./ticket.ts";
import { createTryOnceMore } from "./try-once-more.ts";
import { readWork } from "./work-record.ts";

/** Does what a command still needs from others, one task at a time, and then says what came of it. */
export function createCarryOut(deps: {
  readonly tickets: TicketRepository;
  readonly works: WorkRepository;
  readonly contents: Contents;
  readonly evaluate: Pick<ReturnType<typeof createEvaluate>, "isHeard">;
  readonly execution: { readonly stopActs: StopActs };
  readonly engineering: {
    readonly changeActs: ChangeActs;
    readonly changeSituation: ChangeSituation;
    readonly preservationRisk: PreservationRisk;
  };
  readonly epoch: Epoch;
  /** Somebody has something new to do for the Work. */
  readonly wake: (unit: string) => void;
  readonly ask: Ask;
  readonly newId: () => string;
  readonly sha256: Sha256;
  readonly now: () => string;
}) {
  const { tickets, works, wake, now } = deps;
  const steps = createSteps(deps);
  const askStop = createAskStop({ ...deps, steps });
  const discard = createDiscard({ ...deps, steps });
  const tryOnceMore = createTryOnceMore({ ...deps, steps, askStop });

  async function readRequest(place: Place): Promise<Waited> {
    const { request } = readWork(works, place.unit);
    if ((await deps.contents.read(request)) === null)
      return steps.refuse(place, stillUnreadable(place.errand.notice));
    works.update(place.unit, (work) => ({ ...work, requestLostSince: null }));
    return steps.finish(place, tasksDone["read-request"]);
  }

  /** Only after the ticket says what there is to say now: what is open there is what is left. */
  function tell(place: Place): Waited {
    const { id, unit, errand } = place;
    const { on, resumes, notice } = errand;
    const work = readWork(works, unit);
    const isHeard = !holds(work, on, on?.causes ?? []) && deps.evaluate.isHeard(unit);
    if (resumes && !isHeard) return { waitSeconds: 1 };
    const ticket = readTicket(tickets, id);
    const isOpen = ticket.notices.open.some(
      ({ number, about }) => number === notice && about.key !== "limit",
    );
    const reply = carriedOut(work, errand, { ticket, now: now() }, isOpen);
    steps.record(place, () => reply);
    wake(unit);
    return undefined;
  }

  /** null: nothing more is done for it. The end of the Work, if it has to end, is its answer. */
  function find(id: string, command: string): Place | null {
    const ticket = readTicket(tickets, id);
    const errand = errandIn(ticket, command);
    if (!errand || readWork(works, ticket.open!.unit).status !== "active") return null;
    const { unit } = ticket.open!;
    return { id, unit, errand, command: ticket.commands.find((each) => each.id === command)! };
  }

  /** Of a Work that is over, and not of the unit that is open. */
  function findDiscard(id: string, command: string) {
    const given = readTicket(tickets, id).commands.find((each) => each.id === command)!;
    const { answer } = given;
    return typeof answer === "object" && answer?.kind === "discard-work" ? { given, answer } : null;
  }

  return {
    /** What names the next thing to do. null: nothing. */
    pending(id: string, command: string): string | null {
      if (findDiscard(id, command)) return "discard";
      const errand = find(id, command)?.errand;
      return errand ? [errand.tasks.length, errand.before?.askedAt].join() : null;
    },
    async run(id: string, command: string, signal: AbortSignal): Promise<Waited> {
      const ofWork = findDiscard(id, command);
      if (ofWork) return discard.ofWork(id, ofWork.given, ofWork.answer, signal);
      const place = find(id, command);
      if (place === null) return undefined;
      const [task] = place.errand.tasks;
      switch (task?.kind) {
        case undefined:
          return tell(place);
        case "read-request":
          return readRequest(place);
        case "save-in-run":
        case "save-after-run":
        case "look-again":
          return tryOnceMore(place, task, signal);
        case "discard":
          return discard.ofNotice(place, task, signal);
        case "grantAttempt":
        case "restartQueue":
        case "checkAgain":
        case "proceed":
        case "setLimit":
        case "continueFromSafePoint":
          return askStop(place, task, signal);
      }
    },
  };
}
