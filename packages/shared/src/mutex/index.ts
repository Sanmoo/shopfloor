import { AsyncLocalStorage } from "node:async_hooks";

const held = new AsyncLocalStorage<number>();

/** One caller at a time, in order of arrival. `position` is the position of the module that owns the mutex. */
export function createMutex(position: number): <T>(work: () => Promise<T>) => Promise<T> {
  let last: Promise<unknown> = Promise.resolve();
  return async (work) => {
    const outer = held.getStore() ?? 0;
    if (outer >= position) throw new Error(`mutex ${position} taken while holding mutex ${outer}`);
    const mine = last.then(() => held.run(position, work));
    last = mine.catch(() => undefined);
    return await mine;
  };
}
