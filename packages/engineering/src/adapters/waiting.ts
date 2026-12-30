import type { Clock } from "@factory/shared/clock";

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
