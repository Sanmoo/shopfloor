import { systemClock, type Clock } from "../clock/index.ts";

/** Tests only. `advance` moves both clocks and wakes the sleepers in order; `set` moves only `now`. */
export function controlledClock(
  start: string,
): Clock & { advance(ms: number): Promise<void>; set(instant: string): void } {
  let now = Temporal.Instant.from(start);
  let elapsed = 0;
  const sleepers = new Set<{ at: number; wake: () => void }>();

  const moveTo = (at: number) => {
    now = now.add({ milliseconds: at - elapsed });
    elapsed = at;
  };

  return {
    now: () => now,
    elapsed: () => elapsed,
    sleep: (ms, signal) =>
      new Promise((resolve) => {
        if (ms <= 0 || signal?.aborted) return resolve();
        const sleeper = { at: elapsed + ms, wake: resolve };
        sleepers.add(sleeper);
        signal?.addEventListener("abort", () => {
          // `advance` would still stop where it was to wake up.
          sleepers.delete(sleeper);
          resolve();
        });
      }),
    async advance(ms) {
      const end = elapsed + ms;
      for (;;) {
        // Who was awakened runs first: it may sleep again before the end. Whoever does real I/O
        // between two sleeps may not sleep again in time, within this same `advance`.
        await systemClock.sleep(0);
        const [next] = [...sleepers].filter(({ at }) => at <= end).sort((a, b) => a.at - b.at);
        if (next === undefined) break;
        sleepers.delete(next);
        moveTo(next.at);
        next.wake();
      }
      moveTo(end);
    },
    set(instant) {
      now = Temporal.Instant.from(instant);
    },
  };
}
