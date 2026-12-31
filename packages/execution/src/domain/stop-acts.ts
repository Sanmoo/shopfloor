import type { ActAnswer } from "../api/stop-acts.ts";
import type { Stop, StopAct, StopCause } from "../api/types.ts";
import { changeOccurrence, occurrenceAt, riskIn, saveAgain } from "./cessation.ts";
import { type Limit, usedUp } from "./limits.ts";
import { finalOf } from "./finishing.ts";
import type { Process } from "./process.ts";
import { isWholeAboveZero } from "./request.ts";
import { firstProgress, type Delivery, type Run } from "./run.ts";
import { askAgain } from "./publication.ts";
import { discardWork } from "./saving.ts";
import {
  type FailedOperation,
  type Moment,
  resolveCauses,
  showLimits,
  stopForUnreadableProcess,
} from "./stops.ts";

/** Without `conflict`, which only who keeps the acts knows. */
type Answer = Exclude<ActAnswer, { readonly kind: "conflict" }>;
export type Decided<Extra = never> = { readonly run: Run; readonly answer: Answer | Extra };

const done = (run: Run, { stop }: Stop): Decided => ({
  run,
  answer: {
    kind: "done",
    remaining: run.stops
      .filter((each) => each.stop === stop)
      .flatMap(({ causes }) => causes.map(({ code }) => code)),
  },
});

/** The team may give up the work at risk also when nobody could open an episode about it, and the stop does not offer that. */
const isFor = ({ code, acts }: StopCause, act: StopAct) =>
  acts.includes(act) || (act === "continueFromSafePoint" && code === "not-preserved");

/** Only on a stop that is still open, and that has a cause for the act, of a run that goes on. Throws for one that the run never had. */
export function actOn<Extra = never>(
  run: Run,
  stop: string,
  act: StopAct,
  decide: (open: Stop) => Decided<Extra>,
): Decided<Extra> {
  const open = run.stops.find((each) => each.stop === stop);
  if (!open && !run.resolvedStops.includes(stop))
    throw new Error(`the run never had the stop ${stop}`);
  const final = finalOf(run);
  if (final) return { run, answer: final };
  if (!open) return { run, answer: { kind: "already-resolved" } };
  return open.causes.some((cause) => isFor(cause, act))
    ? decide(open)
    : { run, answer: { kind: "not-applicable" } };
}

const resolveWith = (run: Run, { stop }: Stop, act: StopAct): Run =>
  resolveCauses(run, stop, (cause) => isFor(cause, act));

/** The limit only grows when it was reached: an attempt that failed for good may have left others. */
export function grantAttempt(run: Run, open: Stop): Decided {
  const granted = changeOccurrence(run, open.position!, ({ limits, ...each }) => ({
    ...each,
    limits: { ...limits, attempts: Math.max(limits.attempts, each.attempt + 1) },
  }));
  return done(resolveWith(granted, open, "grantAttempt"), open);
}

export function restartQueue(run: Run, open: Stop): Decided {
  const restarted = changeOccurrence(run, open.position!, (each) => ({ ...each, queue: null }));
  return done(resolveWith(restarted, open, "restartQueue"), open);
}

export function proceed(
  run: Run,
  open: Stop,
): Decided<{ readonly kind: "no-balance"; readonly lacking: readonly Limit[] }> {
  const lacking = usedUp(run, open.position);
  if (lacking.length > 0) return { run, answer: { kind: "no-balance", lacking } };
  return done(resolveWith(run, open, "proceed"), open);
}

const limitNames = {
  minutes: { key: "minutes", text: "os minutos não são um número inteiro acima de zero" },
  cost: { key: "costMicroUsd", text: "o custo não é um número inteiro acima de zero" },
} as const;

export function setLimit(
  run: Run,
  open: Stop,
  { limit, value }: { readonly limit: keyof typeof limitNames; readonly value: number },
): Decided<{ readonly kind: "invalid"; readonly reason: string }> {
  const { key, text } = limitNames[limit];
  if (!isWholeAboveZero(value)) return { run, answer: { kind: "invalid", reason: text } };
  const changed = changeOccurrence(run, open.position!, ({ limits, ...each }) => ({
    ...each,
    limits: { ...limits, [key]: value },
  }));
  return done(showLimits(changed), open);
}

/** What was not saved is lost, and the activity begins again from the last safe point. */
export const continueFromSafePoint = (run: Run, open: Stop): Decided =>
  done(resolveWith(discardWork(run, open.position!), open, "continueFromSafePoint"), open);

/** Whether somebody may still look at what the delivery left. */
const isUnsettled = (delivery: Delivery | null): delivery is Delivery =>
  delivery !== null && (delivery.judgement === null || delivery.judgement.kind === "not-preserved");

/**
 * The work that could not be brought stays at risk until somebody can: who saves it, once the sandbox is asked about, or else who judges what was
 * delivered. `asked`: with the question made again. The new number makes it another one. `isUnderWay`: the last one has no answer yet. null: the
 * stop is not about that, or nobody can look any more.
 */
function lookAgain(
  run: Run,
  { position, causes }: Stop,
): { readonly asked: Run; readonly isUnderWay: boolean } | null {
  if (!causes.some(({ code }) => code === "not-preserved")) return null;
  const { sandbox } = run;
  if (sandbox?.preservation) {
    // Somebody else may have asked just before.
    const isUnderWay = riskIn(sandbox) === null;
    return { isUnderWay, asked: isUnderWay ? run : saveAgain(run) };
  }
  const { delivery } = occurrenceAt(run, position!);
  if (!isUnsettled(delivery)) return null;
  const asked = changeOccurrence(run, position!, (each) => ({
    ...each,
    delivery: { ...delivery, number: delivery.number + 1, judgement: null },
  }));
  return { asked, isUnderWay: delivery.judgement === null };
}

/**
 * That sandbox answers again, and what is at risk there may be saved now: it is asked about once more, without the team. Only once for each stop,
 * recorded with the question: a sandbox that comes and goes would be asked forever. A question that is under way comes first, and spends nothing.
 */
export function askAlone(run: Run, resource: string): Run {
  if (run.sandbox?.resource !== resource || run.level.level === "ended") return run;
  for (const open of run.stops) {
    const work = lookAgain(run, open);
    if (work && !work.isUnderWay && !run.askedAlone.includes(open.stop))
      return { ...work.asked, askedAlone: [...run.askedAlone, open.stop] };
  }
  return run;
}

/**
 * What the team fixed is asked about again, by who asked before. `process`: as it can be read now. null: it still cannot. `failed`: the operations
 * that begin another series.
 */
export function checkAgain(
  run: Run,
  open: Stop,
  process: Process | null,
  moment: Moment,
): Decided & { readonly failed: readonly FailedOperation[] } {
  const { stop, position, causes } = open;
  const failed = causes.flatMap(({ details }) =>
    details?.kind === "operation" ? [details.operation] : [],
  );
  // Who publishes looks again only at a new request, and it begins by the rules of always.
  const isHeld = causes.some(({ code }) => code === "native-held");
  const isUnread = causes.some(({ code }) => code === "process-unreadable");
  const work = lookAgain(run, open);
  const asked = work?.asked ?? (isHeld ? askAgain(run, position!) : run);
  const resolved = resolveCauses(
    asked,
    stop,
    ({ code, acts }) => acts.includes("checkAgain") && !(work && code === "not-preserved"),
  );
  const read = isUnread ? readAgain(resolved, process, moment) : resolved;
  return { ...done(read, open), failed };
}

/** A run whose process nobody could read, not even at its start, only now has its first activity. */
function readAgain(run: Run, process: Process | null, moment: Moment): Run {
  if (process === null) return stopForUnreadableProcess(run, moment);
  if (run.occurrences.length > 0) return run;
  const { occurrences, decisions, end } = firstProgress(process, moment.now);
  return { ...run, occurrences, decisions, end };
}
