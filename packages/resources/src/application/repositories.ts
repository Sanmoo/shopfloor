import type { ImagePreparation, Owner } from "../api/types.ts";
import type { Allocation, Decision, ExecutionCapacity } from "../domain/execution-capacity.ts";
import type { Grant } from "../domain/grant.ts";
import type { Image } from "../domain/image.ts";
import type { Resource } from "../domain/resource.ts";

export type Answer = { readonly kind: string };

/** A command of the team. The same identity gets the same answer, and has no second effect. */
export type Receipt = {
  readonly id: string;
  readonly at: string;
  readonly author: string;
  readonly act: string;
  readonly input: object;
};
type Conflict = { readonly kind: "conflict" };
export type Receipts = {
  /** Keeps an answer that changes no aggregate, as a refusal. */
  keep<A extends Answer>(receipt: Receipt, answer: A): A | Conflict;
};

/** There is always one, and so nobody creates it. `id`: the allocation that is asked about. */
export type ExecutionCapacityRepository = {
  find(id: string): ExecutionCapacity;
  /** Every slot that is taken. */
  inForce(): readonly (Allocation & {
    readonly provider: string;
    readonly state: "granted" | "ending";
  })[];
  /** The identities of the allocations that are ending. */
  ending(): readonly string[];
  /** One transaction: loads, applies `decide`, and saves the allocation that changed. */
  update<A extends Answer>(id: string, decide: (current: ExecutionCapacity) => Decision<A>): A;
};

/** One that is in the records. `damaged`: what it says cannot be read. */
export type Found<Aggregate> = { readonly id: string } & (
  | { readonly aggregate: Aggregate }
  | { readonly damaged: true }
);
type Decided<Aggregate, A> = { readonly aggregate: Aggregate; readonly answer: A };
export type Repository<Aggregate> = {
  /** Throws when the record is damaged. */
  find(id: string): Aggregate | undefined;
  /** From the first one. Never throws because of a damaged one. */
  all(): readonly Found<Aggregate>[];
  /** One transaction. Throws if it already exists. */
  create<A extends Answer>(id: string, decided: Decided<Aggregate, A>): A;
  /** One transaction: loads, applies `decide`, saves. Throws if it does not exist. */
  update<A extends Answer>(id: string, decide: (current: Aggregate) => Decided<Aggregate, A>): A;
};

/** Of what has an end. */
type WithOpen<Aggregate> = Repository<Aggregate> & {
  /** The ones that are not over. Never throws because of a damaged one, which is as it was before. */
  open(): readonly Found<Aggregate>[];
};
export type GrantRepository = WithOpen<Grant>;

export type ImageRepository = Repository<Image> & {
  /** The identities of the ones that still have something to do. */
  pending(): readonly string[];
};

/** To create throws also when the request has another one, or the owner has another one open. A damaged record counts as open. */
export type ResourceRepository = WithOpen<Resource> & {
  ofRequest(request: string): Resource | undefined;
  /** Of one allocation. Throws when one of them is damaged. */
  ofSlot(slot: string): readonly Resource[];
  /** The same, and never throws because of a damaged one. */
  inSlot(slot: string): readonly Found<Resource>[];
  /** Throws when one of them is damaged. */
  ofOwner(owner: Owner): readonly Resource[];
  /** The identities of the ones that still have something to do. */
  pending(): readonly string[];
  /** The identities that the providers gave to all of them. */
  instances(): readonly string[];
  hasOpen(owner: Owner): boolean;
  /** Also when it is damaged. */
  has(id: string): boolean;
  /** Of each preparation that has a sandbox, also of damaged ones. `lastUsedAt`: when the last one of a work was created. */
  uses(): readonly (ImagePreparation & {
    readonly lastUsedAt: string | null;
    readonly isInUse: boolean;
  })[];
  /** As `update`, for a command. */
  obey<A extends Answer>(
    id: string,
    decide: (current: Resource) => Decided<Resource, A>,
    receipt: Receipt,
  ): A | Conflict;
};
