import type { Sandboxes } from "../api/sandboxes.ts";
import type { ReasonCode } from "../api/types.ts";
import { type ExecutionCapacity, known } from "./execution-capacity.ts";
import { type Image, snapshotOf } from "./image.ts";
import { reasonOf } from "./reason.ts";

export type SandboxRequest = Parameters<Sandboxes["request"]>[0];
export type SandboxAnswer = Awaited<ReturnType<Sandboxes["request"]>>;

/** Why a creation does not go on now. */
export type Waiting = Extract<
  ReasonCode,
  | "withheld"
  | "provider-silent"
  | "provider-limit"
  | "key-missing"
  | "other-account"
  | "key-refused"
>;
/** The end of one that was never created. */
type Outcome = "slot-unusable" | "image-changed" | "provider-failure" | "invalid-request";

/** The record of one sandbox. It exists before anything is asked of the provider. */
export type Resource = {
  readonly id: string;
  readonly request: SandboxRequest;
  readonly provider: string;
  /** What still forbids to destroy the sandbox. Both are born with it. */
  readonly openProtections: readonly ("use" | "preservation")[];
  /**
   * The creation that was sent, and the account it went to, which is the one of the instance. Without an instance,
   * nobody knows whether there is one, and so it is never sent again. Only a conclusive refusal takes it back.
   */
  readonly creation: {
    readonly at: string;
    readonly project: string;
    readonly region: string;
  } | null;
  /** The identity that the provider gave. */
  readonly instance: string | null;
  /** The program inside answered: commands may run there. */
  readonly isReady: boolean;
  /** Its owner was told that it is ready. */
  readonly isOffered: boolean;
  readonly waiting: Waiting | null;
  readonly outcome: Outcome | null;
};

export const isOpen = ({ outcome }: Resource): boolean => outcome === null;
export const awaitsCreation = (resource: Resource): boolean =>
  isOpen(resource) && resource.creation === null;

const isInForce = (capacity: ExecutionCapacity, { slot, owner }: SandboxRequest) =>
  known(capacity, { id: slot, owner })?.kind === "granted";

function endOf(outcome: Outcome): SandboxAnswer {
  switch (outcome) {
    case "slot-unusable":
    case "image-changed":
      return { kind: outcome };
    case "provider-failure":
      return { kind: "failed", reason: reasonOf(outcome) };
    case "invalid-request":
      return { kind: "rejected", reason: reasonOf(outcome) };
  }
}

const isSame = (one: SandboxRequest, other: SandboxRequest) =>
  one.owner.unit === other.owner.unit &&
  one.slot === other.slot &&
  one.image.image === other.image.image &&
  one.image.preparation === other.image.preparation;

/** The answer to a request that already has its resource. */
export function answerTo(
  resource: Resource,
  request: SandboxRequest,
  capacity: ExecutionCapacity,
): SandboxAnswer {
  if (!isSame(resource.request, request)) return { kind: "conflict" };
  if (resource.outcome !== null) return endOf(resource.outcome);
  // Its end does not depend on when the provider confirms it.
  if (!isInForce(capacity, request)) return { kind: "slot-unusable" };
  if (resource.isReady) return { kind: "ready", resource: resource.id };
  return { kind: "wait", reason: reasonOf(resource.waiting ?? "creating", resource.provider) };
}

/** The answer to a new request. `resource`: what to record. Without it, something is in the way. */
export function register(
  id: string,
  request: SandboxRequest,
  facts: {
    readonly capacity: ExecutionCapacity;
    readonly providers: readonly { readonly name: string; readonly capacity: number }[];
    readonly isWithheld: boolean;
    /** The owner has another sandbox that may still act. */
    readonly hasPrevious: boolean;
    readonly image: Image | undefined;
  },
): { readonly resource?: Resource; readonly answer: SandboxAnswer } {
  const { capacity, providers, isWithheld, hasPrevious, image } = facts;
  const allocation = capacity.find(({ id: slot }) => slot === request.slot);
  const provider = providers.find(({ name }) => name === allocation?.provider);
  if (!isInForce(capacity, request) || !provider || provider.capacity === 0) {
    return { answer: { kind: "slot-unusable" } };
  }
  if (isWithheld) return { answer: { kind: "wait", reason: reasonOf("withheld") } };
  if (hasPrevious) return { answer: { kind: "wait", reason: reasonOf("previous-not-ceased") } };
  if (snapshotOf(image, request.image, provider.name) === null) {
    return { answer: { kind: "image-changed" } };
  }
  const resource: Resource = {
    id,
    request,
    provider: provider.name,
    openProtections: ["use", "preservation"],
    creation: null,
    instance: null,
    isReady: false,
    isOffered: false,
    waiting: null,
    outcome: null,
  };
  return { resource, answer: { kind: "wait", reason: reasonOf("creating") } };
}

/** The last look before the creation leaves. `sent`: from its record on, it counts as sent. */
export function sendCreation(
  current: Resource,
  creation: NonNullable<Resource["creation"]>,
  { capacity, image }: { readonly capacity: ExecutionCapacity; readonly image: Image | undefined },
): {
  readonly aggregate: Resource;
  readonly answer:
    | { readonly kind: "sent"; readonly snapshot: string }
    | { readonly kind: "not-sent" };
} {
  const answer = { kind: "not-sent" } as const;
  if (!awaitsCreation(current)) return { aggregate: current, answer };
  if (!isInForce(capacity, current.request)) {
    return { aggregate: { ...current, outcome: "slot-unusable" }, answer };
  }
  const snapshot = snapshotOf(image, current.request.image, current.provider);
  if (snapshot === null) return { aggregate: { ...current, outcome: "image-changed" }, answer };
  return {
    aggregate: { ...current, creation, waiting: null },
    answer: { kind: "sent", snapshot },
  };
}

/** What the provider answered. While it does not, there is nothing to conclude. */
export function concludeCreation(
  current: Resource,
  answer:
    | { readonly kind: "created"; readonly instance: string }
    | { readonly kind: "refused"; readonly cause: "limit" | "failure" | "invalid" },
): Resource {
  if (answer.kind === "created") return { ...current, instance: answer.instance };
  const refused = { ...current, creation: null };
  switch (answer.cause) {
    case "limit":
      return { ...refused, waiting: "provider-limit" };
    case "failure":
      return { ...refused, outcome: "provider-failure" };
    case "invalid":
      return { ...refused, outcome: "invalid-request" };
  }
}
