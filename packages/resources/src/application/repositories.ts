import type { Decision, ExecutionCapacity } from "../domain/execution-capacity.ts";

export type Answer = { readonly kind: string };

/** There is always one, and so nobody creates it. `id`: the allocation that is asked about. */
export type ExecutionCapacityRepository = {
  find(id: string): ExecutionCapacity;
  /** One transaction: loads, applies `decide`, and saves the allocation that changed. */
  update<A extends Answer>(id: string, decide: (current: ExecutionCapacity) => Decision<A>): A;
};
