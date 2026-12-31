import type { InSandbox } from "./ports.ts";

/** In milliseconds, from the first one. */
const steps = [0, 30_000, 120_000];

export type ThreeSteps = (step: () => Promise<InSandbox>) => Promise<InSandbox>;

/** Until the first that works. Without one, answers the last. `stopping`: of the module; from then on, no other step begins. */
export function createThreeSteps(
  clock: {
    /** Milliseconds that never jump. */
    readonly elapsed: () => number;
    /** Ends early when the signal aborts. */
    readonly sleep: (ms: number, signal: AbortSignal) => Promise<void>;
  },
  stopping: AbortSignal,
): ThreeSteps {
  return async (step) => {
    const begin = clock.elapsed();
    let answer: InSandbox = { kind: "silent" };
    for (const at of steps) {
      await clock.sleep(at - (clock.elapsed() - begin), stopping);
      if (stopping.aborted) break;
      answer = await step();
      if (answer.kind === "done") break;
    }
    return answer;
  };
}
