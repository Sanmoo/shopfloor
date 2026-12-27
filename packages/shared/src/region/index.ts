import { AsyncLocalStorage } from "node:async_hooks";

const inside = new AsyncLocalStorage<number>();

/** One caller at a time, in order of arrival. `position` is the position of the module that owns the region. */
export function createRegion(position: number): <T>(work: () => Promise<T>) => Promise<T> {
  let last: Promise<unknown> = Promise.resolve();
  return async (work) => {
    const outer = inside.getStore() ?? 0;
    if (outer >= position)
      throw new Error(`region ${position} entered from inside region ${outer}`);
    const mine = last.then(() => inside.run(position, work));
    last = mine.catch(() => undefined);
    return await mine;
  };
}
