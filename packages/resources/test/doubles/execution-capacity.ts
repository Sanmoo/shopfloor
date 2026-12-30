import type { ExecutionCapacityRepository } from "../../src/application/repositories.ts";
import type { Allocation } from "../../src/domain/execution-capacity.ts";
import { reach, type Writes } from "./writes.ts";

/** `kept`: what a small database would have. */
export function executionCapacityInMemory(
  kept: Map<string, Allocation>,
  writes: Writes,
): ExecutionCapacityRepository {
  const find = (id: string) => {
    reach(writes);
    return [...kept.values()].filter((other) => other.state !== "ended" || other.id === id);
  };
  return {
    find,
    inForce: () => find("") as ReturnType<ExecutionCapacityRepository["inForce"]>,
    ending: () =>
      find("")
        .filter(({ state }) => state === "ending")
        .map(({ id }) => id),
    update(id, decide) {
      const { allocation, answer } = decide(find(id));
      if (allocation) {
        kept.set(allocation.id, allocation);
        const inForce = [...kept.values()].filter(({ state }) => state !== "ended");
        if (new Set(inForce.map(({ owner }) => owner.unit)).size < inForce.length) {
          throw new Error(`${allocation.owner.unit} has two allocations in force`);
        }
        writes.done += 1;
      }
      return answer;
    },
  };
}
