import type { ActAnswer, StopActs } from "@factory/execution/api/stop-acts";
import type { Task } from "../domain/commands/given.ts";
import { activityLimited, limitDone, runIsOver, tasksDone } from "../domain/texts/notice-reply.ts";
import { notProceeding } from "../domain/work/errand.ts";
import { limitFixed } from "../domain/work/events.ts";
import { runOver, type Work } from "../domain/work/work.ts";
import type { Ask } from "./ask.ts";
import type { Place, Steps, Waited } from "./errand-steps.ts";
import type { TicketRepository, WorkRepository } from "./ports.ts";
import { readTicket } from "./ticket.ts";
import { readWork } from "./work-record.ts";

/** What Execution does about a stop. */
type OnStop = Exclude<
  Task,
  Extract<Task, { readonly kind: "save-after-run" | "look-again" | "read-request" | "discard" }>
>;
type Done = Extract<ActAnswer, { readonly kind: "done" }>;

/** It goes out by another way, and until it arrives Execution counts with the one of before. */
const isReserveOwed = ({ currentRun }: Work): boolean =>
  currentRun !== null && currentRun.reserve.confirmed < currentRun.reserve.version;

export function createAskStop({
  tickets,
  works,
  execution: { stopActs },
  steps: { askedNow, finish, pass, refuse },
  wake,
  ask,
}: {
  readonly tickets: TicketRepository;
  readonly works: WorkRepository;
  readonly execution: { readonly stopActs: StopActs };
  readonly steps: Steps;
  readonly wake: (unit: string) => void;
  readonly ask: Ask;
}) {
  async function send(
    task: OnStop,
    { run, stop }: { readonly run: string; readonly stop: string },
  ) {
    const on = { run, stop, act: task.id };
    switch (task.kind) {
      case "setLimit":
        return await stopActs.setLimit({ ...on, limit: task.limit, value: task.value });
      case "save-in-run":
        return await stopActs.checkAgain(on);
      case "grantAttempt":
      case "restartQueue":
      case "checkAgain":
      case "proceed":
      case "continueFromSafePoint":
        return await stopActs[task.kind](on);
    }
  }

  function done(place: Place, task: OnStop, { remaining }: Done): Waited {
    const { unit, errand } = place;
    switch (task.kind) {
      case "setLimit": {
        const { limit, before, value } = task;
        works.update(unit, (work) => limitFixed(work, errand.on!, task));
        const change = [before, value] as const;
        const text = errand.resumes
          ? limitDone("limite", limit, change)
          : activityLimited(limit, change);
        return finish(place, text);
      }
      case "save-in-run":
        // Otherwise there is nothing to save there any more.
        if (!remaining.includes("not-preserved")) return finish(place, tasksDone.checkAgain);
        return askedNow(place);
      case "proceed":
      case "continueFromSafePoint":
        return finish(place, null);
      case "grantAttempt":
      case "restartQueue":
      case "checkAgain":
        return finish(place, tasksDone[task.kind]);
    }
  }

  return async (place: Place, task: OnStop, signal: AbortSignal): Promise<Waited> => {
    const { id, unit, command, errand } = place;
    const on = errand.on!;
    if (task.kind === "proceed" && isReserveOwed(readWork(works, unit))) return { waitSeconds: 1 };
    const what = `${task.kind} of the command ${command.id}`;
    const answer = await ask(signal, what, () => send(task, on));
    switch (answer?.kind) {
      case undefined:
        return undefined;
      case "withheld":
        return { waitSeconds: 60 };
      case "done":
        return done(place, task, answer);
      case "already-resolved":
      case "not-applicable":
        // It was saved before, or lost: the next look says which.
        return task.kind === "save-in-run" ? askedNow(place) : pass(place);
      case "final": {
        const { outcome, spent } = answer;
        works.update(unit, (work) => runOver(work, on.run, { outcome, spent }));
        wake(unit);
        // What was given up is lost anyway.
        return errand.loss ? pass(place) : refuse(place, runIsOver(errand.notice));
      }
      case "no-balance": {
        const ticket = readTicket(tickets, id);
        return refuse(place, notProceeding(readWork(works, unit), errand, answer.lacking, ticket));
      }
      case "conflict":
      case "invalid":
        throw new Error(`Execution did not take ${what}: ${answer.kind}`);
    }
  };
}
