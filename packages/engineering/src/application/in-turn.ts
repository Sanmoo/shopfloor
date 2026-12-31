export type InTurn = <T>(sandbox: string, work: () => Promise<T>) => Promise<T>;

/** One operation at a time in each sandbox, in the order that they were asked for. */
export function createInTurn(): InTurn {
  const last = new Map<string, Promise<unknown>>();
  return async (sandbox, work) => {
    const mine = (last.get(sandbox) ?? Promise.resolve()).then(work);
    // Only who asked for it receives its failure.
    last.set(
      sandbox,
      mine.catch(() => undefined),
    );
    return await mine;
  };
}
