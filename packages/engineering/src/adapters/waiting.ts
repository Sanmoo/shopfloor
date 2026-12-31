import type { Clock } from "@factory/shared/clock";
import type { WithDeadline } from "../application/ports.ts";

/** `stopping`: of the module. From then on, nobody waits. */
export function createWaiting(clock: Clock, stopping: AbortSignal) {
  /** Whether it ended within this time. */
  return async (ms: number, ended: Promise<void>): Promise<boolean> => {
    const over = new AbortController();
    const late = clock.sleep(ms, AbortSignal.any([over.signal, stopping])).then(() => false);
    const isInTime = await Promise.race([ended.then(() => true), late]);
    over.abort();
    return isInTime;
  };
}

/** Runs the work with a signal that aborts at this instant, at the stop of the module, and when the work ends. */
export function createWithDeadline(clock: Clock, stopping: AbortSignal): WithDeadline {
  return async (deadlineAt, work) => {
    const over = new AbortController();
    const left = clock.now().until(deadlineAt).total("milliseconds");
    const late = clock.sleep(left, over.signal).then(() => over.abort());
    try {
      return await work(AbortSignal.any([over.signal, stopping]));
    } finally {
      over.abort();
      await late;
    }
  };
}
