export type InTurn = <T>(place: string, work: () => Promise<T>) => Promise<T>;

/** One operation at a time in each place, as a sandbox, in the order that they were asked for. */
export function createInTurn(): InTurn {
  const last = new Map<string, Promise<unknown>>();
  return async (place, work) => {
    const mine = (last.get(place) ?? Promise.resolve()).then(work);
    // Only who asked for it receives its failure.
    last.set(
      place,
      mine.catch(() => undefined),
    );
    return await mine;
  };
}
