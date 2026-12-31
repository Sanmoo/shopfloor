import type { Level, Position } from "../api/types.ts";
import { isStricter } from "./orders.ts";
import type { Run } from "./run.ts";

/** What the Installation withheld the last time someone asked it. */
export type Restriction = { readonly start: boolean; readonly finish: boolean };

/** What was asked of an occurrence before now. The record may have changed in the meantime. */
export type Asked = { readonly position: Position; readonly attempt: number };

/** The stricter of what the requester and the Installation let. */
export function levelNow({ level }: Run, { start, finish }: Restriction): Level {
  const ofInstallation = finish ? "interrupted" : start ? "suspended" : "free";
  return isStricter(ofInstallation, level) ? ofInstallation : level.level;
}

const isCurrent = ({ outcome, occurrences }: Run, { position, attempt }: Asked) =>
  outcome === null &&
  occurrences.some(
    (each) => each.position === position && each.attempt === attempt && each.result === null,
  );

/** Whether what is under way has to end now, without a result. */
export const mustCease = (run: Run, restriction: Restriction): boolean =>
  ["interrupted", "ended"].includes(levelNow(run, restriction));

/** Whether an attempt, an invocation or a native activity may begin. Never beside an invocation that did not end. */
export const mayStart = (
  run: Run,
  restriction: Restriction,
  asked: Asked & { readonly hasBalance: boolean },
): boolean =>
  isCurrent(run, asked) &&
  levelNow(run, restriction) === "free" &&
  run.invocations.every(({ endedAt }) => endedAt !== null) &&
  asked.hasBalance;

/** Whether a delivery may be accepted, sent back or ended by a native activity. */
export const mayFinish = (run: Run, restriction: Restriction, asked: Asked): boolean =>
  isCurrent(run, asked) && !mustCease(run, restriction);

/**
 * Whether what a delivery left may be judged once more, because the team asked for it after it could not be brought. It is to save the work, and
 * accepts nothing: the Installation may be stopping, and the team may have interrupted the run.
 */
export const mayCheckAgain = (run: Run, asked: Asked): boolean =>
  isCurrent(run, asked) &&
  run.level.level !== "ended" &&
  run.occurrences.some(
    ({ position, delivery }) => position === asked.position && delivery?.judgement === null,
  ) &&
  run.stops.some(
    ({ position, causes }) =>
      position === asked.position && causes.some(({ code }) => code === "not-preserved"),
  );

/** Whether what a delivery left may be judged now. */
export const mayJudge = (run: Run, restriction: Restriction, asked: Asked): boolean =>
  mayFinish(run, restriction, asked) || mayCheckAgain(run, asked);

/** Whether an answer about a native activity holds, at any level. `last`: the number of the one before it. */
export const mayAnswer = (
  run: Run,
  asked: Asked & { readonly number: number; readonly last: number },
): boolean => isCurrent(run, asked) && asked.number > asked.last;
