import type { Sandboxes } from "../api/sandboxes.ts";
import { type Blocked, wait } from "./blocked.ts";
import { type ExecutionCapacity, known } from "./execution-capacity.ts";
import { type Image, snapshotOf, sourceOf, type Sponsor, type Step } from "./image.ts";
import { type Informed, untold } from "./informed.ts";
import { beginLooksLater, type Looks } from "./looks.ts";
import { reasonOf, type Waiting } from "./reason.ts";

export type SandboxRequest = Parameters<Sandboxes["request"]>[0];
export type SandboxAnswer = Awaited<ReturnType<Sandboxes["request"]>>;

/** Why it does not serve its request, once nothing of it can act any more. An auxiliary one that is not needed any more has `image-changed`. */
export type Outcome =
  | "slot-unusable"
  | "image-changed"
  | "provider-failure"
  | "invalid-request"
  | "not-operable"
  | "recovered"
  | "vanished";

/** It goes on until a reading proves that the instance stopped. Nothing takes it back. */
export type Ending = {
  readonly reason: Outcome;
  /** `since`: when the end became due. */
  readonly looks: Looks;
  /** The instant of each one, recorded before it leaves. */
  readonly sendings: readonly string[];
};

/** What the other modules are told. `open/2`: it came back for the second time. `over`: it stopped, or was never created. */
export type Fact = "open" | `open/${number}` | "over";

/** The record of one sandbox. It exists before anything is asked of the provider. */
export type Resource = {
  readonly id: string;
  /** What it was created for. `id` null: its owner did not ask for it. */
  readonly request: Omit<SandboxRequest, "id"> & { readonly id: string | null };
  /** The step of that preparation that runs inside. It is never offered, and nobody else holds its protections. Null: the owner works there. */
  readonly auxiliary: Step | null;
  readonly provider: string;
  /** What still forbids to destroy the sandbox. Both are born with it. */
  readonly openProtections: readonly ("use" | "preservation")[];
  /** The failures to preserve its progress. At most one is open. */
  readonly episodes: { readonly open: string | null; readonly closed: readonly string[] };
  /** Each act of the team that gave up the progress of an episode. */
  readonly discards: readonly { readonly episode: string; readonly act: string }[];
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
  /** An operation may have reached it: there may be progress inside. */
  readonly isUsed: boolean;
  /** What was put inside by its name, from before it was sent. */
  readonly contents: readonly { readonly name: string; readonly identity: string }[];
  /** When the program inside was first called. */
  readonly openingSince: string | null;
  /** The program inside answered: commands may run there. */
  readonly isReady: boolean;
  /** Its owner was told that it is ready. */
  readonly isOffered: boolean;
  readonly waiting: Waiting | null;
  /** What only the team can solve, until the instance is created or the program inside is called. */
  readonly blocked: Blocked | null;
  /** To find out what became of a creation without an answer, or whether the instance still runs. Null: nobody has to. */
  readonly looks: Looks | null;
  /** How many times nobody knew whether it still ran, and it did. */
  readonly returns: number;
  /** When one more reading was asked for, by the team or by the sending of an end, until it is made. */
  readonly check: string | null;
  /** Since both protections are gone. */
  readonly ending: Ending | null;
  /** The proof that the instance cannot act any more. `ended`: the provider still showed it, stopped. `absent`: it did not. */
  readonly cessation: "ended" | "absent" | null;
  /** The provider was asked to erase what stopped, or never will be. */
  readonly isCleaned: boolean;
  readonly outcome: Outcome | null;
  /** The last fact that each one confirmed. */
  readonly told: Readonly<Record<Informed, Fact | null>>;
};

export const isOpen = ({ outcome }: Resource): boolean => outcome === null;
export const awaitsCreation = (resource: Resource): boolean =>
  isOpen(resource) && resource.creation === null;

/** Something was sent, and nobody knows whether there is an instance. */
export const isUncertain = (resource: Resource): boolean =>
  isOpen(resource) && resource.creation !== null && resource.instance === null;

export const isOpening = (resource: Resource): boolean =>
  isOpen(resource) && resource.instance !== null && !resource.isReady && resource.ending === null;

/** Commands may run there. */
export const isOperable = (resource: Resource): boolean =>
  isOpen(resource) && resource.isReady && resource.ending === null;

/** Its owner may use it: it was offered, and nothing began to end it. While that holds, a protection is open. */
export const isUsable = (resource: Resource): boolean => resource.isOffered && isOperable(resource);

/** Recorded before anything is sent inside. From then on only its protections let it end. */
export const use = (resource: Resource): Resource =>
  resource.isUsed ? resource : { ...resource, isUsed: true };

/** A name belongs to the first identity that came with it, also when nobody knows whether the content arrived. */
export function nameContent(
  resource: Resource,
  name: string,
  identity: string,
): { readonly aggregate: Resource; readonly answer: { readonly kind: "named" | "conflict" } } {
  const { contents } = resource;
  const known = contents.find((content) => content.name === name);
  if (known !== undefined) {
    const kind = known.identity === identity ? "named" : "conflict";
    return { aggregate: resource, answer: { kind } };
  }
  return {
    aggregate: { ...resource, contents: [...contents, { name, identity }] },
    answer: { kind: "named" },
  };
}

export function factOf({ outcome, isReady, returns }: Resource): Fact | null {
  if (outcome !== null) return "over";
  if (!isReady) return null;
  return returns === 0 ? "open" : `open/${returns}`;
}

export function untoldOf(resource: Resource): readonly Informed[] {
  const fact = factOf(resource);
  return fact === null ? [] : untold(resource.told, fact);
}

export const isInForce = (capacity: ExecutionCapacity, { slot, owner }: Sponsor) =>
  known(capacity, { id: slot, owner })?.kind === "granted";

/** The provider where that slot may have a new sandbox. null: it will never give one. */
export function servedBy<Provider extends { readonly name: string; readonly capacity: number }>(
  capacity: ExecutionCapacity,
  sponsor: Sponsor,
  providers: readonly Provider[],
): Provider | null {
  if (!isInForce(capacity, sponsor)) return null;
  const allocation = capacity.find(({ id }) => id === sponsor.slot);
  const provider = providers.find(({ name }) => name === allocation?.provider);
  return provider !== undefined && provider.capacity > 0 ? provider : null;
}

/** The program inside is called now. The time it has counts from the first call. */
export function begunOpening(resource: Resource, now: string): Resource {
  const { openingSince, waiting } = resource;
  // It is after now only if the clock went back.
  const isKnown = openingSince !== null && openingSince <= now;
  if (!isOpening(resource) || (isKnown && waiting === null)) return resource;
  return {
    ...resource,
    waiting: null,
    blocked: null,
    openingSince: isKnown ? openingSince : now,
  };
}

/** Why what is due to it does not go on now. */
export function hold(resource: Resource, waiting: Waiting, now: string): Resource {
  if (awaitsCreation(resource) || isOpening(resource)) return wait(resource, waiting, now);
  return isOpen(resource) && resource.waiting !== waiting
    ? { ...resource, waiting, blocked: null }
    : resource;
}

function endOf(outcome: Outcome): SandboxAnswer {
  switch (outcome) {
    case "slot-unusable":
    case "image-changed":
      return { kind: outcome };
    case "provider-failure":
    case "not-operable":
    case "recovered":
    case "vanished":
      return { kind: "failed", reason: reasonOf(outcome) };
    case "invalid-request":
      return { kind: "rejected", reason: reasonOf(outcome) };
  }
}

const isSame = (one: Resource["request"], other: SandboxRequest) =>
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
  // Who used it let go of it: it does not serve any more, and it is not over yet.
  if (resource.isReady && resource.ending) {
    return { kind: "wait", reason: reasonOf("cessation-unconfirmed") };
  }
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
  const provider = servedBy(capacity, request, providers);
  if (provider === null) return { answer: { kind: "slot-unusable" } };
  if (isWithheld) return { answer: { kind: "wait", reason: reasonOf("withheld") } };
  if (hasPrevious) return { answer: { kind: "wait", reason: reasonOf("previous-not-ceased") } };
  if (snapshotOf(image, request.image, provider.name) === null) {
    return { answer: { kind: "image-changed" } };
  }
  const resource = born(id, request, provider.name, null);
  return { resource, answer: { kind: "wait", reason: reasonOf("creating") } };
}

/** Nothing was sent yet. */
export function born(
  id: string,
  request: Resource["request"],
  provider: string,
  auxiliary: Resource["auxiliary"],
): Resource {
  return {
    id,
    request,
    auxiliary,
    provider,
    openProtections: ["use", "preservation"],
    episodes: { open: null, closed: [] },
    discards: [],
    creation: null,
    instance: null,
    isUsed: false,
    contents: [],
    openingSince: null,
    isReady: false,
    isOffered: false,
    waiting: null,
    blocked: null,
    looks: null,
    returns: 0,
    check: null,
    ending: null,
    cessation: null,
    isCleaned: false,
    outcome: null,
    told: { execution: null, engineering: null },
  };
}

function originOf({ id, auxiliary, request, provider }: Resource, image: Image | undefined) {
  if (auxiliary !== null) return sourceOf(image, id);
  const snapshot = snapshotOf(image, request.image, provider);
  return snapshot === null ? null : { snapshot };
}

/** The last look before the creation leaves. `sent`: from its record on, it counts as sent. */
export function sendCreation(
  current: Resource,
  creation: NonNullable<Resource["creation"]>,
  { capacity, image }: { readonly capacity: ExecutionCapacity; readonly image: Image | undefined },
): {
  readonly aggregate: Resource;
  readonly answer:
    | {
        readonly kind: "sent";
        readonly from: "construction" | { readonly snapshot: string };
      }
    | { readonly kind: "not-sent" };
} {
  const answer = { kind: "not-sent" } as const;
  if (!awaitsCreation(current)) return { aggregate: current, answer };
  if (!isInForce(capacity, current.request)) {
    return { aggregate: { ...current, outcome: "slot-unusable" }, answer };
  }
  const from = originOf(current, image);
  if (from === null) return { aggregate: { ...current, outcome: "image-changed" }, answer };
  return {
    aggregate: {
      ...wait(current, null, creation.at),
      creation,
      looks: beginLooksLater(creation.at),
    },
    answer: { kind: "sent", from },
  };
}

/** What the provider answered. While it does not, there is nothing to conclude. */
export function concludeCreation(
  current: Resource,
  answer:
    | { readonly kind: "created"; readonly instance: string }
    | { readonly kind: "refused"; readonly cause: "limit" | "failure" | "invalid" },
  now: string,
): Resource {
  if (answer.kind === "created") {
    return { ...current, instance: answer.instance, blocked: null, looks: null };
  }
  const refused = { ...current, creation: null, looks: null };
  switch (answer.cause) {
    case "limit":
      return wait(refused, "provider-limit", now);
    case "failure":
      return { ...refused, outcome: "provider-failure" };
    case "invalid":
      return { ...refused, outcome: "invalid-request" };
  }
}
