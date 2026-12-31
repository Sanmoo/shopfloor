import type { EndCause, Position } from "../api/types.ts";
import { limitEffects, occurrenceAt, requireEndOf } from "./cessation.ts";
import type { Run } from "./run.ts";
import { type Moment, spentOf, stopForLimit } from "./stops.ts";

export type Limit = Extract<
  EndCause,
  "occurrence-time" | "occurrence-cost" | "reserve-time" | "reserve-cost"
>;

const secondsIn = (minutes: number | null) => (minutes ?? Number.POSITIVE_INFINITY) * 60;

/** What is left of each limit, in seconds or in micro-dollars. Less than zero after more was spent. Infinity where there is no limit. */
export function balancesOf(run: Run, position: Position): Readonly<Record<Limit, number>> {
  const { spent, limits } = occurrenceAt(run, position);
  const total = spentOf(run);
  return {
    "occurrence-time": secondsIn(limits.minutes) - spent.seconds,
    "occurrence-cost": (limits.costMicroUsd ?? Number.POSITIVE_INFINITY) - spent.costMicroUsd,
    "reserve-time": secondsIn(run.reserve.minutes) - total.seconds,
    "reserve-cost": run.reserve.costMicroUsd - total.costMicroUsd,
  };
}

export function secondsLeft(run: Run, position: Position): number {
  const balances = balancesOf(run, position);
  return Math.min(balances["occurrence-time"], balances["reserve-time"]);
}

/** The limit that ends the work now: of the two of time, or of the two of cost, the one with less left. null: there is balance. */
export function limitReached(
  run: Run,
  position: Position,
  {
    unrecordedSeconds,
    judgesCost,
  }: { readonly unrecordedSeconds: number; readonly judgesCost: boolean },
): Limit | null {
  const balances = balancesOf(run, position);
  const lesser = (one: Limit, other: Limit) => (balances[other] < balances[one] ? other : one);
  const time = lesser("occurrence-time", "reserve-time");
  if (balances[time] <= unrecordedSeconds) return time;
  const cost = lesser("occurrence-cost", "reserve-cost");
  return judgesCost && balances[cost] <= 0 ? cost : null;
}

const reachedBy = (run: Run, position: Position) =>
  (Object.entries(balancesOf(run, position)) as [Limit, number][])
    .filter(([, balance]) => balance <= 0)
    .map(([limit]) => limitEffects[limit].stops);

export const hasBalance = (run: Run, position: Position): boolean =>
  reachedBy(run, position).length === 0;

/** Before anything begins, each limit without balance is a cause to stop. */
export const stopWithoutBalance = (run: Run, position: Position, moment: Moment): Run =>
  reachedBy(run, position).reduce(
    (stopped, code) => stopForLimit(stopped, occurrenceAt(stopped, position), code, moment),
    run,
  );

/** Of the invocations in a turn, by what is recorded. The ones that only wait for the judgement of what they delivered go on. */
export const requireEndAtLimits = (run: Run, at: string): Run =>
  run.invocations.reduce((current, { id, position, turns }) => {
    if (turns.every(({ to }) => to !== null)) return current;
    const cause = limitReached(current, position, { unrecordedSeconds: 0, judgesCost: true });
    return cause === null ? current : requireEndOf(current, id, { at, cause });
  }, run);
