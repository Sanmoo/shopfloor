import type { Context } from "./check.ts";

/** In milliseconds. */
export type Limits = {
  /** For a warm run. Null when there is no number to compare with. */
  readonly target: number | null;
  readonly ceiling: number;
};

const ceilings = {
  fast: { warm: 20_000, cold: 60_000 },
  ci: { warm: 180_000, cold: 300_000 },
  full: { warm: 600_000, cold: 900_000 },
};
const targets = { internal: 10_000, contract: 30_000, "cross-cutting": 120_000 };
const internalWithGo = 20_000;
const fullTarget = 600_000;

/** Only a decision of a person changes these numbers. */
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
