import { availableParallelism } from "node:os";

/** The results, in the order of the items. At most one item per CPU at a time, each one in its turn. */
export async function onePerCpu<Item, Result>(
  items: readonly Item[],
  work: (item: Item) => Promise<Result>,
): Promise<readonly Result[]> {
  const results: Result[] = [];
  const pending = items.entries();
  const takeTurns = async () => {
    for (const [index, item] of pending) results[index] = await work(item);
  };
  await Promise.all(Array.from({ length: availableParallelism() }, takeTurns));
  return results;
}
