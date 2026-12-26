import type { Clock } from "./times.ts";

/** Time only passes when the test says so. */
export function fakeClock(): Clock & { advance(to: number): void } {
  let now = 0;
  const waiting: { limit: number; resolve: () => void }[] = [];
  return {
    elapsed: () => now,
    past: (limit) =>
      new Promise((resolve) => {
        if (now > limit) resolve();
        else waiting.push({ limit, resolve });
      }),
    advance(to) {
      now = to;
      for (const { limit, resolve } of waiting) if (now > limit) resolve();
    },
  };
}
