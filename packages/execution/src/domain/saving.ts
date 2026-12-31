import type { ChangeAroundActivity } from "../api/change-around-activity.ts";
import type { Position, Risk } from "../api/types.ts";
import { changeOccurrence, discarded, isBeingLeft, isHeld, riskIn } from "./cessation.ts";
import { isCeasing } from "./invocation.ts";
import type { Occurrence, Run } from "./run.ts";
import { type Moment, resolveAt, stopForRisk } from "./stops.ts";

type Answer = Awaited<ReturnType<ChangeAroundActivity["preserve"]>>;

/** How many turns began in the sandbox of the run. */
export const turnsIn = ({ sandbox, invocations }: Run): number =>
  invocations.reduce(
    (total, each) => total + (each.sandbox === sandbox?.resource ? each.turns.length : 0),
    0,
  );

/** Whether nothing else can begin in the sandbox: it only waits to be left, or somebody is leaving it. */
export const isSandboxOver = (run: Run): boolean => {
  const { sandbox, invocations } = run;
  if (!sandbox) return false;
  return (
    sandbox.isLost ||
    sandbox.hasRefused ||
    sandbox.isDiscarded ||
    isBeingLeft(run) ||
    invocations.some((each) => each.sandbox === sandbox.resource && each.commands === "abandoned")
  );
};

/**
 * Whether what an agent did is only in the sandbox, and has to be saved before another one begins there. Not while something may still change it,
 * nor while the sandbox does not answer: who works on the activity asks whether it is alive.
 */
export function mustSave(run: Run): boolean {
  const { sandbox, invocations, occurrences } = run;
  if (!sandbox || invocations.some(isCeasing)) return false;
  if (sandbox.preservation) return sandbox.preservation.answer === null;
  return (
    !sandbox.isSilent &&
    !occurrences.some(({ delivery }) => isHeld(delivery)) &&
    turnsIn(run) > sandbox.savedTurns
  );
}

/** Engineering accepted what the last turn left: all that is there is safe. */
export const noteInspected = (run: Run): Run => ({
  ...run,
  sandbox: run.sandbox && {
    ...run.sandbox,
    inspectedTurns: turnsIn(run),
    savedTurns: turnsIn(run),
  },
});

/**
 * Before Engineering is asked to save what is in the sandbox. `isFinal`: from here on nothing begins in it. A question without an answer stays the
 * same one. Of what the team gave up, nothing is asked.
 */
export function beginSaving(run: Run, isFinal: boolean): Run {
  const sandbox = run.sandbox!;
  const { preservation, isDiscarded, user } = sandbox;
  if (preservation?.isFinal || (preservation?.answer === null && !isFinal)) return run;
  const asked = { ...run, sandbox: { ...sandbox, preservation: { isFinal, answer: null } } };
  if (isDiscarded) return dropWork(asked);
  return changeOccurrence(asked, user.position, (each) => ({
    ...each,
    preservations: each.preservations + 1,
  }));
}

/** Nothing in the sandbox is still to be saved. A delivery that nobody could judge there goes with it: its work is at a safe point, or given up. */
function dropWork(run: Run): Run {
  const sandbox = run.sandbox!;
  const { preservation, user } = sandbox;
  const safe = {
    ...run,
    sandbox: {
      ...sandbox,
      savedTurns: turnsIn(run),
      preservation: preservation?.isFinal ? ({ isFinal: true, answer: "safe" } as const) : null,
    },
  };
  return changeOccurrence(safe, user.position, (each) => ({
    ...each,
    delivery: isUnjudgeable(each) ? discarded(each.delivery) : each.delivery,
  }));
}
const isUnjudgeable = ({ delivery }: Occurrence) => delivery?.judgement?.kind === "not-preserved";

/** What Engineering answered to the question. About what the team gave up in the meantime, it does not count. */
export function noteSaved(run: Run, answer: Answer, moment: Moment): Run {
  const { sandbox } = run;
  if (!sandbox?.preservation || sandbox.preservation.answer !== null) return run;
  const { position } = sandbox.user;
  if (answer.kind !== "not-preserved")
    return dropWork(resolveAt(run, position, ({ code }) => code === "not-preserved"));
  const { risk } = answer;
  const kept = {
    ...run,
    sandbox: { ...sandbox, preservation: { ...sandbox.preservation, answer: risk } },
  };
  return stopForRisk(kept, position, risk, moment);
}

const notSaved: Risk = {
  episode: null,
  cause: {
    code: "preservation-failed",
    text: "um defeito da Factory impediu de guardar o progresso",
  },
  safePoint: null,
  atRisk: [],
  dataMissing: true,
};

/** The question failed again and again: nobody knows whether anything was saved. */
export const giveUpSaving = (run: Run, moment: Moment): Run =>
  noteSaved(run, { kind: "not-preserved", risk: notSaved }, moment);

/** The team authorized the loss. The attempt goes on from the last safe point, in another sandbox. */
export function discardWork(run: Run, position: Position): Run {
  const forgotten = changeOccurrence(run, position, (each) => ({
    ...each,
    delivery:
      isUnjudgeable(each) || each.delivery?.judgement === null
        ? discarded(each.delivery)
        : each.delivery,
  }));
  if (!forgotten.sandbox) return forgotten;
  const { sandbox } = forgotten;
  return dropWork({ ...forgotten, sandbox: { ...sandbox, isDiscarded: true } });
}

/** Resources ends the sandbox once nobody uses it. Its allocation goes too, unless there is work in it that nobody saved. */
export function leaveEnvironment(run: Run, now: string): Run {
  const allocation = run.allocation as string;
  const risk = run.sandbox && riskIn(run.sandbox);
  const left = { ...run, allocation: null, sandbox: null };
  if (risk) return { ...left, retained: { allocation, episode: risk.episode, cause: risk.cause } };
  const event = { kind: "environment-released", at: now, allocation } as const;
  return { ...left, environmentEvents: [...run.environmentEvents, event] };
}
