import type { Slots } from "../api/slots.ts";
import type { Owner } from "../api/types.ts";
import { reasonOf } from "./reason.ts";

export type Allocation = {
  readonly id: string;
  readonly owner: Owner;
  /** null: it ended before it was granted. */
  readonly provider: string | null;
  /** `ending`: it accepts no new use, and still holds its slot. */
  readonly state: "granted" | "ending" | "ended";
  /** Since when it is in that state. */
  readonly since: string;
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

type Configured = readonly { readonly name: string; readonly capacity: number }[];

/** Where the next slot is. `capacity`: only what is in force. `providers`: in the order of the Configuration. */
export function freeProvider(capacity: ExecutionCapacity, providers: Configured) {
  const limit = providers.reduce((sum, provider) => sum + provider.capacity, 0);
  if (capacity.length >= limit) return undefined;
  return providers.find(
    ({ name, capacity: most }) =>
      capacity.filter(({ provider }) => provider === name).length < most,
  );
}

export function grant(
  capacity: ExecutionCapacity,
  { id, owner }: Need,
  providers: Configured,
  now: string,
): Decision<Answer<"request">> {
  const answer = known(capacity, { id, owner });
  if (answer) return { answer };
  // Nobody knows the identity: everything here is in force.
  const active = capacity.find((other) => isOf(owner, other));
  if (active) {
    const kind = active.state === "ending" ? "owner-ending" : "owner-active";
    return { answer: { kind, id: active.id } };
  }

  const free = freeProvider(capacity, providers);
  if (free === undefined) {
    return { answer: { kind: "unavailable", reason: reasonOf("no-slot") } };
  }
  return {
    allocation: { id, owner, provider: free.name, state: "granted", since: now },
    answer: { kind: "granted" },
  };
}

/** One that was granted only begins to end: what is under it may still act. */
export function end(
  capacity: ExecutionCapacity,
  { id, owner }: Need,
  now: string,
): Decision<Answer<"end">> {
  const answer = known(capacity, { id, owner });
  if (answer && answer.kind !== "granted") return { answer: { kind: answer.kind } };
  const granted = capacity.find((other) => other.id === id);
  return granted
    ? { allocation: { ...granted, state: "ending", since: now }, answer: { kind: "ending" } }
    : {
        allocation: { id, owner, provider: null, state: "ended", since: now },
        answer: { kind: "ended" },
      };
}

/** Nothing holds the slot any more. */
export function conclude(
  capacity: ExecutionCapacity,
  id: string,
  now: string,
): Decision<{ readonly kind: "concluded" | "unchanged" }> {
  const ending = capacity.find((other) => other.id === id && other.state === "ending");
  return ending
    ? { allocation: { ...ending, state: "ended", since: now }, answer: { kind: "concluded" } }
    : { answer: { kind: "unchanged" } };
}
