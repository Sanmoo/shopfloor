import type { OccurrenceState, RunState } from "../api/run-situation.ts";
import { isHeld } from "./cessation.ts";
import { delays } from "./delays.ts";
import type { Delay } from "./environment.ts";
import { isStopped } from "./preparation.ts";
import { levelNow, type Restriction } from "./recording.ts";
import type { Occurrence, Run } from "./run.ts";
import { isSandboxOver } from "./saving.ts";

export const stateOfRun = ({ outcome, level }: Run): RunState =>
  outcome ?? (level.level === "ended" ? "ending" : "open");

/** Whether the requester and the Installation let the next thing of the activity happen. */
function isFree(run: Run, { delivery, publication }: Occurrence, restriction: Restriction) {
  const level = levelNow(run, restriction);
  const phase = publication?.phase;
  // An answer that is still to come, nobody holds.
  if (level === "free" || phase === "asked" || phase === "applied") return true;
  // What the agent, or who publishes, already gave, only an interruption does.
  return level === "suspended" && (phase === "answered" || isHeld(delivery));
}

/**
 * Why an activity that nobody works on does not go on. What it recorded of itself comes first. The rest it never records, because something else has
 * to end before it: an order holds what is still to be judged, or the sandbox is being left. null: nothing holds it.
 */
export function delayOf(run: Run, occurrence: Occurrence, restriction: Restriction): Delay | null {
  const { delay, since, delivery, publication } = occurrence;
  if (delay) return delay;
  if (!isFree(run, occurrence, restriction))
    return { reason: run.level.level === "free" ? delays.stopping : delays.level, since };
  const needsSandbox = !publication && !isHeld(delivery);
  return needsSandbox && isSandboxOver(run) ? { reason: delays.previous, since } : null;
}

/** What anyone may say of it now. */
export function stateOf(
  run: Run,
  occurrence: Occurrence,
  restriction: Restriction,
): OccurrenceState {
  const { position, result, waiting, isAttemptOpen } = occurrence;
  if (result) return "done";
  if (run.outcome !== null) return "superseded";
  if (run.invocations.some((each) => each.position === position && each.endedAt === null))
    return "in-progress";
  if (isStopped(run, position, null)) return "stopped";
  // Nothing begins any more, nor waits.
  if (run.level.level === "ended") return "superseded";
  if (waiting) return "waiting";
  return isAttemptOpen && delayOf(run, occurrence, restriction) === null ? "in-progress" : "due";
}

/** Goes in every change of a run: the activities that are not as they were in `before` are so since now. */
export function dateStates(
  run: Run,
  before: Run,
  restriction: Restriction,
  now: () => string,
): Run {
  const hasChanged = (each: Occurrence) => {
    const known = before.occurrences.find(({ position }) => position === each.position);
    // A new one is dated already.
    return known && stateOf(run, each, restriction) !== stateOf(before, known, restriction);
  };
  if (!run.occurrences.some(hasChanged)) return run;
  return {
    ...run,
    occurrences: run.occurrences.map((each) =>
      hasChanged(each) ? { ...each, since: now() } : each,
    ),
  };
}
