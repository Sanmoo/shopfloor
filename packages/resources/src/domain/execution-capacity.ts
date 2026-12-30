import type { Slots } from "../api/slots.ts";
import type { Owner } from "../api/types.ts";
import { reasonOf } from "./reason.ts";

export type Allocation = {
  readonly id: string;
  readonly owner: Owner;
  /** null: it ended before it was granted. */
  readonly provider: string | null;
  readonly state: "granted" | "ended";
};
/** Every allocation in force, and the one that is asked about, also when it is over. */
export type ExecutionCapacity = readonly Allocation[];
/** `allocation`: what changed. Without it, there is nothing to record. */
export type Decision<Answer> = { readonly allocation?: Allocation; readonly answer: Answer };

type Need = Parameters<Slots["request"]>[0];
type Answer<F extends keyof Slots> = Awaited<ReturnType<Slots[F]>>;

const isOf = (owner: Owner, allocation: Allocation) => owner.unit === allocation.owner.unit;

/** What an identity already has. undefined: nobody knows it. */
export function known(capacity: ExecutionCapacity, { id, owner }: Need) {
  const allocation = capacity.find((other) => other.id === id);
  return allocation && { kind: isOf(owner, allocation) ? allocation.state : ("conflict" as const) };
}

/** `providers`: in the order of the Configuration. */
export function grant(
  capacity: ExecutionCapacity,
  { id, owner }: Need,
  providers: readonly { readonly name: string; readonly capacity: number }[],
): Decision<Answer<"request">> {
  const answer = known(capacity, { id, owner });
  if (answer) return { answer };
  // Nobody knows the identity: everything here is in force.
  const active = capacity.find((other) => isOf(owner, other));
  if (active) return { answer: { kind: "owner-active", id: active.id } };

  const limit = providers.reduce((sum, provider) => sum + provider.capacity, 0);
  const free = providers.find(
    ({ name, capacity: most }) =>
      capacity.filter(({ provider }) => provider === name).length < most,
  );
  if (free === undefined || capacity.length >= limit) {
    return { answer: { kind: "unavailable", reason: reasonOf("no-slot") } };
  }
  return {
    allocation: { id, owner, provider: free.name, state: "granted" },
    answer: { kind: "granted" },
  };
}

export function end(capacity: ExecutionCapacity, { id, owner }: Need): Decision<Answer<"end">> {
  const answer = known(capacity, { id, owner });
  if (answer && answer.kind !== "granted") return { answer: { kind: answer.kind } };
  const provider = capacity.find((other) => other.id === id)?.provider ?? null;
  return { allocation: { id, owner, provider, state: "ended" }, answer: { kind: "ended" } };
}
