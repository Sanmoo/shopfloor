import type { Final } from "../api/types.ts";
import { owe } from "./events.ts";
import { isCeasing } from "./invocation.ts";
import type { Run } from "./run.ts";
import { spentOf } from "./stops.ts";

/**
 * How the run finishes now. Only once nothing of it acts or may still act, and its environment is not of it any more: its work was saved, given up, or
 * stays with who may still save it. The end that the requester asked for comes before the one of the process. null: something is still missing.
 */
export function outcomeOf(run: Run): NonNullable<Run["outcome"]> | null {
  const { allocation, sandbox, invocations, level, end } = run;
  if (allocation !== null || sandbox !== null || invocations.some(isCeasing)) return null;
  if (level.level === "ended") return "ended";
  return end && "concluded";
}

/** What was still open or waiting is over with it. */
export function finish(run: Run, outcome: NonNullable<Run["outcome"]>, now: string): Run {
  const finished = { ...run, outcome, finishedAt: now };
  const spent = spentOf(run);
  if (outcome === "ended")
    return owe(finished, now, { kind: "ended", spent, retained: run.retained });
  const { show, outcome: reached } = run.end!;
  return owe(finished, now, { kind: "concluded", end: { outcome: reached, show }, spent });
}

/** What everything that comes too late gets. null: the run goes on. */
export const finalOf = (run: Run): Final | null =>
  run.outcome && { kind: "final", outcome: run.outcome, spent: spentOf(run) };
