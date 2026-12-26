import type { Context } from "./check.ts";

/** In milliseconds. */
export type Limits = {
  /** For a warm run. Null when there is no number to compare with. */
  readonly target: number | null;
  readonly ceiling: number;
};

// Only a decision of a person changes the numbers of this file.
const ceilings = {
  fast: { warm: 20_000, cold: 60_000 },
  ci: { warm: 180_000, cold: 300_000 },
  full: { warm: 600_000, cold: 900_000 },
};
const targets = { internal: 10_000, contract: 30_000, "cross-cutting": 120_000 };
const internalWithGo = 20_000;
const fullTarget = 600_000;
/** Of the mutation. */
export const mutationCeiling = 600_000;

export function limitsOf({ mode, selection }: Context, cache: "warm" | "cold"): Limits {
  const modeTargets = { fast: null, ci: targetOf(selection), full: fullTarget };
  return { target: modeTargets[mode], ceiling: ceilings[mode][cache] };
}

function targetOf({ class: changeClass, checks }: Context["selection"]): number | null {
  if (!changeClass) return null;
  if (changeClass.name === "internal" && checks.go) return internalWithGo;
  return targets[changeClass.name];
}

/** The time since the command was called. */
export type Clock = {
  elapsed(): number;
  /** Resolves when more than `limit` has elapsed. The signal gives up on it. */
  past(limit: number, signal: AbortSignal): Promise<void>;
};

/** Waits for the work, but not beyond the ceiling. Gives the time since the command was called. */
export async function untilCeiling(
  work: Promise<unknown>,
  ceiling: number,
  clock: Clock,
): Promise<number> {
  const over = new AbortController();
  await Promise.race([work, clock.past(ceiling, over.signal)]);
  over.abort();
  return clock.elapsed();
}
