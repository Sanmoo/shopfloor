import type { Clock } from "@factory/shared/clock";

/** Runs `work` with a signal that aborts after `seconds`, or together with `stopping`. */
export const deadlineOf =
  (clock: Clock, stopping: AbortSignal) =>
  async <T>(seconds: number, work: (signal: AbortSignal) => Promise<T>): Promise<T> => {
    const late = new AbortController();
    const ended = new AbortController();
    const timeout = clock.sleep(seconds * 1000, ended.signal).then(() => late.abort());
    try {
      return await work(AbortSignal.any([late.signal, stopping]));
    } finally {
      // Nothing waits for the time any more.
      ended.abort();
      await timeout;
    }
  };
