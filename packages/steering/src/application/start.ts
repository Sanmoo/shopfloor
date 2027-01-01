import type { OperatingCondition } from "@factory/administration/api/operating-condition";
import type { WorkUnits } from "@factory/engineering/api/work-units";
import type { WorkRuns } from "@factory/execution/api/work-runs";
import { balanceOf } from "../domain/work/due.ts";
import type { RunRequest } from "../domain/work/run.ts";
import {
  notPrepared,
  requestLost,
  startAccepted,
  startAsked,
  startEnded,
  startRefused,
} from "../domain/work/start.ts";
import { registered, registering, type Start, type Work } from "../domain/work/work.ts";
import type { Ask } from "./ask.ts";
import type { createControl } from "./control.ts";
import type { createEvaluate } from "./evaluate.ts";
import type { createPay } from "./pay.ts";
import type { Contents, CycleRecords, TicketRepository, WorkRepository } from "./ports.ts";
import { readTicket, registrationOf } from "./ticket.ts";
import { readWork } from "./work-record.ts";

type Waited = Promise<{ readonly waitSeconds: number } | undefined>;
/** While the Installation stops. */
const untilAnotherStart = { waitSeconds: 60 };
/** How many times a run that nobody asked for yet may have no answer. After that, its slot goes to somebody else. */
const mostTries = 2;

/** Takes a run that has its slot to Execution. */
export function createStart(deps: {
  readonly tickets: TicketRepository;
  readonly records: CycleRecords;
  readonly works: WorkRepository;
  readonly contents: Contents;
  readonly control: Pick<ReturnType<typeof createControl>, "settle">;
  readonly evaluate: Pick<ReturnType<typeof createEvaluate>, "run" | "pending">;
  readonly debts: Pick<ReturnType<typeof createPay>, "pay">;
  readonly operatingCondition: OperatingCondition;
  readonly engineering: { readonly workUnits: WorkUnits };
  readonly execution: { readonly workRuns: WorkRuns };
  readonly ask: Ask;
  readonly now: () => string;
}) {
  const { tickets, records, works, contents, control, evaluate, ask, now } = deps;
  const { workUnits } = deps.engineering;
  /** By the run, since this start: how many times nobody answered while it was prepared. */
  const unanswered = new Map<string, number>();
  const isWithheld = async () =>
    (await deps.operatingCondition.check({ act: "start" })).kind === "withheld";
  const startOf = (unit: string, run: string): Start | null => {
    const { start } = readWork(works, unit);
    return start?.run === run ? start : null;
  };

  function requestOf(unit: string, work: Work, { run, allocation }: Start): RunRequest {
    const { source, page, open } = readTicket(tickets, work.ticket);
    const { binding, request } = open!;
    const { definition, process, repository, target, allowedDestinations } = binding;
    const { reference, url } = page;
    // The title of the request, and not the one of now: whoever opened the ticket may change it at any time.
    const said = {
      source: records.source(source)?.name ?? null,
      reference,
      title: request.title,
      url,
    };
    return {
      run,
      unit,
      definition,
      process,
      targets: [{ repository, name: target }],
      reserve: balanceOf(work),
      allowedDestinations: allowedDestinations === null ? [] : [allowedDestinations],
      allocation,
      files: [{ path: "request/ticket.json", text: JSON.stringify(said) }],
    };
  }

  /** Whether the request is there, and Engineering has the unit. */
  async function prepare(unit: string, run: string, signal: AbortSignal): Promise<boolean> {
    const { ticket, registration } = readWork(works, unit);
    const { binding, request } = readTicket(tickets, ticket).open!;
    if ((await contents.read(request.digest)) === null) {
      works.update(unit, (work) => requestLost(work, run, now()));
      return false;
    }
    if (registration === "done") return true;
    // The ticket may have changed meanwhile.
    if (control.settle(unit).start?.run !== run) return false;
    if (registration === "none") works.update(unit, registering);
    const answer = await ask(signal, `the registration of the Work ${unit}`, () =>
      workUnits.register(registrationOf(unit, binding)),
    );
    if (answer === undefined) return false;
    if (answer.kind === "registered") {
      const { branch } = answer;
      works.update(unit, (work) => registered(work, branch));
      return true;
    }
    works.update(unit, (work) => notPrepared(work, run, "register-unit", answer, now()));
    return false;
  }

  /** From the last question to the request that goes out, nothing waits. */
  async function send(unit: string, run: string, signal: AbortSignal): Waited {
    if (await isWithheld()) return untilAnotherStart;
    const { start } = control.settle(unit);
    if (start?.run !== run) return undefined;
    if (start.request === null)
      works.update(unit, (work) => startAsked(work, run, requestOf(unit, work, start)));
    const { currentRun, start: asked } = readWork(works, unit);
    const { level, version, confirmed } = currentRun!;
    // The level goes first. Before Execution has it, a run that has to end could still begin.
    if (confirmed < version) return undefined;
    const answer = await ask(signal, `the start of the run ${run}`, () =>
      deps.execution.workRuns.implement(asked!.request!),
    );
    switch (answer?.kind) {
      case undefined:
        return undefined;
      case "accepted":
        works.update(unit, (work) => startAccepted(work, run));
        return undefined;
      case "withheld":
        // While the Installation stops, Execution does not say `already-ended`. Nothing was recorded there, and from then on nothing will be.
        if (level !== "ended") return untilAnotherStart;
      // falls through
      case "already-ended":
        works.update(unit, (work) => startEnded(work, run));
        return undefined;
      case "unit-busy":
      case "invalid":
      case "conflict":
        works.update(unit, (work) => startRefused(work, run, answer, now()));
        return undefined;
    }
  }

  /** As far as the request that goes out for the first time. */
  async function begin(unit: string, run: string, signal: AbortSignal): Waited {
    if (await isWithheld()) return untilAnotherStart;
    const { start, registration } = readWork(works, unit);
    if (start?.run !== run) return undefined;
    if ((unanswered.get(run) ?? 0) >= mostTries) {
      unanswered.delete(run);
      const step = registration === "done" ? "read-change" : "register-unit";
      works.update(unit, (work) => notPrepared(work, run, step, undefined, now()));
      return undefined;
    }
    if (!(await prepare(unit, run, signal))) return undefined;
    // The comment of the pull request says something of the Work from the beginning.
    control.settle(unit);
    await deps.debts.pay(unit, "engineering", signal);
    // What the last evaluation found may be old: since then somebody may not answer any more, or this Controller just started.
    await evaluate.run(unit, signal);
    // Something happened while they answered, and nobody knows yet what follows from it.
    if (evaluate.pending(unit, readWork(works, unit)) !== null) return { waitSeconds: 1 };
    return await send(unit, run, signal);
  }

  return {
    /** What names the next step of a run, or null: it waits for its level to go out, or for a person. */
    pending(unit: string): string | null {
      const { start, currentRun, failed } = readWork(works, unit);
      if (start!.request === null) return "prepare";
      const { version, confirmed } = currentRun!;
      return confirmed < version || failed?.retryAt === null ? null : `ask ${version}`;
    },

    async run(unit: string, run: string, signal: AbortSignal): Waited {
      try {
        const asked = startOf(unit, run)?.request !== null;
        return await (asked ? send(unit, run, signal) : begin(unit, run, signal));
      } catch (error) {
        const start = startOf(unit, run);
        if (start?.request === null) unanswered.set(run, (unanswered.get(run) ?? 0) + 1);
        else unanswered.delete(run);
        // It was given up, or is over, in the meantime: its failure would stay with nobody to end it.
        if (start === null) return undefined;
        throw error;
      }
    },
  };
}
