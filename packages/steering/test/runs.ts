import type { Over } from "../src/domain/work/run.ts";

/** What a run is asked for with. The allocation is its own. */
export const asked = (run: string) => ({
  run,
  allocation: `allocation of ${run}`,
  minutes: 240,
  costMicroUsd: 30_000_000,
});

export const spent = { seconds: 5400, costMicroUsd: 3_200_000, unknownMessages: 1 };
export const over: Over = { outcome: "ended", spent };
