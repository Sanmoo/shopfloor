import type { Owner } from "../api/types.ts";
import type { Decision, ExecutionCapacity } from "../domain/execution-capacity.ts";
import type { Resource } from "../domain/resource.ts";

export type Answer = { readonly kind: string };

/** There is always one, and so nobody creates it. `id`: the allocation that is asked about. */
export type ExecutionCapacityRepository = {
  find(id: string): ExecutionCapacity;
  /** One transaction: loads, applies `decide`, and saves the allocation that changed. */
  update<A extends Answer>(id: string, decide: (current: ExecutionCapacity) => Decision<A>): A;
};

type Decided<Aggregate, A> = { readonly aggregate: Aggregate; readonly answer: A };
export type Repository<Aggregate> = {
  /** Throws when the record is damaged. */
  find(id: string): Aggregate | undefined;
  /** One transaction. Throws if it already exists. */
  create<A extends Answer>(id: string, decided: Decided<Aggregate, A>): A;
  /** One transaction: loads, applies `decide`, saves. Throws if it does not exist. */
  update<A extends Answer>(id: string, decide: (current: Aggregate) => Decided<Aggregate, A>): A;
};

/** To create throws also when the request has another one, or the owner has another one open. A damaged record counts as open. */
export type ResourceRepository = Repository<Resource> & {
  ofRequest(request: string): Resource | undefined;
  /** The identities of the ones that did not end. */
  open(): readonly string[];
  hasOpen(owner: Owner): boolean;
};
