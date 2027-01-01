import { setTimeout as wait } from "node:timers/promises";

export type Instant = string; // '2026-12-24T19:20:27.123Z'
/** How every instant is written. */
export const textOf = (instant: Temporal.Instant): Instant =>
  instant.toString({ fractionalSecondDigits: 3 });

export type Clock = {
  /** The calendar, in UTC, in milliseconds. For what is recorded. */
  now(): Temporal.Instant;
  /** Milliseconds that never jump, and stop while the machine sleeps. To measure how long something took. */
  elapsed(): number;
  /** Follows `elapsed`. Ends early, without an error, when the signal aborts. */
  sleep(ms: number, signal?: AbortSignal): Promise<void>;
};

export const systemClock: Clock = {
  now: () => Temporal.Instant.fromEpochMilliseconds(Date.now()),
  elapsed: () => performance.now(),
  async sleep(ms, signal) {
    try {
      // For what is already late, Node would write a warning in the log of the Controller.
      await wait(Math.max(0, ms), undefined, { signal });
    } catch {
      // Only the signal gets here, and to end early is what it asked for.
    }
  },
};
