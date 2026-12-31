/** In milliseconds, from the first one. */
const steps = [0, 30_000, 120_000];

/** What another step may change. */
const failures = new Set(["silent", "refused", "damaged", "full", "failed"]);

export type ThreeSteps = <Answer extends { readonly kind: string }>(
  step: () => Promise<Answer>,
  lastAt?: number,
) => Promise<Answer | { readonly kind: "silent" }>;

/** Until the first that works, or that says that no other will. Without one, answers the last. `lastAt`: of `elapsed`; after it, no step begins. `stopping`: of the module; from then on, no other step begins. */
export function createThreeSteps(
  clock: {
    /** Milliseconds that never jump. */
    readonly elapsed: () => number;
    /** Ends early when the signal aborts. */
    readonly sleep: (ms: number, signal: AbortSignal) => Promise<void>;
  },
  stopping: AbortSignal,
): ThreeSteps {
  return async <Answer extends { readonly kind: string }>(
    step: () => Promise<Answer>,
    lastAt = Infinity,
  ) => {
    const begin = clock.elapsed();
    let answer: Answer | { readonly kind: "silent" } = { kind: "silent" };
    for (const at of steps) {
      if (Math.max(begin + at, clock.elapsed()) > lastAt) break;
      await clock.sleep(at - (clock.elapsed() - begin), stopping);
      if (stopping.aborted) break;
      answer = await step();
      if (!failures.has(answer.kind)) break;
    }
    return answer;
  };
}
