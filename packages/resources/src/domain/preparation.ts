import type { Images } from "../api/images.ts";
import type { ContractItem, ImagePreparation, Refusal } from "../api/types.ts";
import type { Account, FailureCode, Image, Preparation, Sponsor } from "./image.ts";
import { untold } from "./informed.ts";
import { reasonOf, type Waiting } from "./reason.ts";
import type { Resource } from "./resource.ts";

export type ObtainAnswer = Awaited<ReturnType<Images["obtain"]>>;

/** From the script until the object is usable. */
export const constructionSeconds = 30 * 60;

/** A step failed, and nobody took it over yet. */
export const isStopped = ({ failure, sponsor }: Preparation): boolean =>
  failure?.slot === sponsor.slot;

/** What the owner of the slot is told: it changes with each step that changes the answer. */
export function factOf(preparation: Preparation): string {
  const { number, state, step } = preparation;
  if (state !== "under-way") return `${number}/${state}`;
  return `${number}/${step}${isStopped(preparation) ? "/failed" : ""}`;
}
export const untoldOf = ({ preparation, told }: Image) => untold(told, factOf(preparation));
export const isUnsettled = (image: Image): boolean =>
  image.preparation.state === "under-way" || untoldOf(image).length > 0;

/** Who asks hears it from the answer. */
function heard(image: Omit<Image, "told">): Image {
  const fact = factOf(image.preparation);
  return { ...image, told: { execution: fact, engineering: fact } };
}

export const reasonOfStep = { construct: "constructing", verify: "verifying" } as const;
export const waitFor = (
  { provider, preparation }: Image,
  waiting: Waiting | null = preparation.waiting,
): ObtainAnswer => ({
  kind: "wait",
  reason: reasonOf(waiting ?? reasonOfStep[preparation.step], provider),
});

/** The next one to be registered is another. */
const withoutAuxiliary = (preparation: Preparation): Preparation => ({
  ...preparation,
  auxiliary: null,
  before: preparation.auxiliary ?? preparation.before,
});

/** Of another slot, the failure is still to be told. */
const untoldTo = (preparation: Preparation | undefined, { slot }: Sponsor) =>
  !preparation?.failure || preparation.failure.slot === slot ? null : preparation.failure;

function begin(last: Preparation | undefined, account: Account, sponsor: Sponsor): Preparation {
  return {
    number: (last?.number ?? 0) + 1,
    account,
    state: "under-way",
    step: "construct",
    sponsor,
    auxiliary: null,
    before: last ? withoutAuxiliary(last).before : null,
    constructingSince: null,
    verifyingSince: null,
    object: null,
    objectSince: null,
    objects: [],
    snapshot: null,
    waiting: null,
    blocked: null,
    refusal: null,
    failure: untoldTo(last, sponsor),
  };
}

/** The step begins again, in another auxiliary. What was saved in the one before may exist, and is never adopted. */
export const beginAgain = (preparation: Preparation, waiting: Waiting | null): Preparation => ({
  ...withoutAuxiliary(preparation),
  waiting,
  verifyingSince: null,
  ...(preparation.step === "construct"
    ? { constructingSince: null, object: null, objectSince: null }
    : {}),
});

const adopt = (preparation: Preparation, sponsor: Sponsor): Preparation => ({
  ...beginAgain(preparation, null),
  blocked: null,
  sponsor,
  failure: untoldTo(preparation, sponsor),
});

export const isIn = (one: Account, other: Account) =>
  one.project === other.project && one.region === other.region;

type Facts = {
  readonly id: string;
  readonly provider: string;
  readonly recipe: string;
  readonly account: Account;
  readonly sponsor: Sponsor;
  readonly supersedes: ImagePreparation | null;
  readonly isWithheld: boolean;
  /** The owner has another sandbox that may still act. */
  readonly hasPrevious: boolean;
  /** Somebody carries the step: the slot is in force, and nothing ended the auxiliary. `waiting`: what holds that one. */
  readonly carried: { readonly waiting: Waiting | null } | null;
  /** The preparation whose object was just looked for, by its number. */
  readonly looked: { readonly number: number; readonly isThere: boolean } | null;
};

/** A refusal is of the files, and counts also without the object. */
const isGone = ({ number, refusal }: Preparation, { looked }: Facts) =>
  refusal === null && looked?.number === number && !looked.isThere;

const serves = (preparation: Preparation, facts: Facts) =>
  !isGone(preparation, facts) && isIn(preparation.account, facts.account);

/** Without the object no auxiliary is born to verify it. */
const isUnread = ({ state, step, number }: Preparation, { looked }: Facts) =>
  state === "under-way" && step === "verify" && looked?.number !== number;

/** The one with the next number. The one before it, if there is one, goes on in the records. */
function renew(image: Image | undefined, facts: Facts) {
  const { account, sponsor } = facts;
  if (!image) return { preparation: begin(undefined, account, sponsor), former: [] };
  const { preparation: last, former } = image;
  const left: Preparation = isGone(last, facts) ? { ...last, state: "absent" } : last;
  return { preparation: begin(last, account, sponsor), former: [...former, left] };
}

const isNamed = ({ number }: Preparation, { id, supersedes }: Facts) =>
  supersedes?.image === id && supersedes.preparation === number;

/** Null: nobody carries its step, or its refusal does not count any more. */
function goingOn(image: Image, facts: Facts) {
  const { state, waiting, number, refusal } = image.preparation;
  if (state === "ready") return { kind: "read" } as const;
  if (refusal !== null) {
    const kind = "refused" as const;
    return isNamed(image.preparation, facts)
      ? null
      : { kind, image: { image: facts.id, preparation: number }, refusal };
  }
  return facts.carried && waitFor(image, facts.carried.waiting ?? waiting);
}

/** What keeps a step from beginning. */
function hindranceOf({ isWithheld, hasPrevious }: Facts) {
  if (isWithheld) return "withheld";
  return hasPrevious ? "previous-not-ceased" : null;
}

/** The failure that the slot used, for who did not hear of it yet. */
function tell(image: Image, slot: string) {
  const { failure } = image.preparation;
  if (failure?.slot !== slot || failure.isTold) return null;
  const next = {
    ...image,
    preparation: { ...image.preparation, failure: { ...failure, isTold: true } },
  };
  return {
    // Meanwhile another owner may carry the step, and has its own facts to hear.
    image: isStopped(next.preparation) ? heard(next) : next,
    answer: { kind: "failed", reason: reasonOf(failure.code) } as const,
  };
}

type Decided = {
  readonly image?: Image;
  readonly answer: ObtainAnswer | { readonly kind: "read" };
};

/** `current`: the image whose preparation still counts. */
function start(image: Image | undefined, current: Image | null, facts: Facts): Decided {
  const { provider, recipe, sponsor } = facts;
  const stopped = current?.preparation.state === "under-way" ? current : null;
  const { preparation, former } = stopped
    ? { preparation: adopt(stopped.preparation, sponsor), former: stopped.former }
    : renew(image, facts);
  const next = heard({ provider, recipe, preparation, former, unread: null });
  return { image: next, answer: waitFor(next) };
}

/** `image`: what to record. `read`: only the provider knows whether the object is still there. */
export function obtain(image: Image | undefined, facts: Facts): Decided {
  const told = image && tell(image, facts.sponsor.slot);
  if (told) return told;
  const current = image && serves(image.preparation, facts) ? image : null;
  const answer = current && goingOn(current, facts);
  if (answer) return { answer };
  const hindrance = hindranceOf(facts);
  if (hindrance) return { answer: { kind: "wait", reason: reasonOf(hindrance) } };
  if (current && isUnread(current.preparation, facts)) return { answer: { kind: "read" } };
  return start(image, current, facts);
}

/** From its record on it counts as sent. */
export const sendObject = (preparation: Preparation, object: string, now: string): Preparation => ({
  ...preparation,
  object,
  objectSince: now,
  objects: [...preparation.objects, object],
});

/** The provider took it: there was room. */
export const keepObject = (preparation: Preparation): Preparation =>
  preparation.blocked === null ? preparation : { ...preparation, blocked: null };

/** The provider refused to save it: there is nothing with that name. */
export const refuseObject = (preparation: Preparation): Preparation => ({
  ...preparation,
  object: null,
  objectSince: null,
  objects: preparation.objects.slice(0, -1),
});

export const construct = (preparation: Preparation, snapshot: string): Preparation => ({
  ...withoutAuxiliary(preparation),
  step: "verify",
  snapshot,
  waiting: null,
  blocked: null,
});

export const verify = (preparation: Preparation): Preparation => ({
  ...withoutAuxiliary(preparation),
  state: "ready",
  waiting: null,
});

/** What is in the files does not serve, whoever asks for it. */
export const refuse = (preparation: Preparation, refusal: Refusal): Preparation => ({
  ...withoutAuxiliary(preparation),
  state: "refused",
  refusal,
  waiting: null,
});

/** The files are not to blame. The step stops until somebody asks again. */
export const fail = (preparation: Preparation, code: FailureCode): Preparation => ({
  ...withoutAuxiliary(preparation),
  failure: { slot: preparation.sponsor.slot, code, isTold: false },
  waiting: null,
});

/** What becomes of the step when its auxiliary ended, or began to, and nobody here asked for it. */
export function settle(preparation: Preparation, { outcome, ending }: Resource): Preparation {
  const reason = outcome ?? ending?.reason;
  switch (reason) {
    case "provider-failure":
    case "invalid-request":
    case "recovered":
      return fail(preparation, "provider-failure");
    case "not-operable":
      return fail(preparation, reason);
    case "vanished":
      return fail(preparation, "step-lost");
    case "slot-unusable":
    case "image-changed":
    case undefined:
      return preparation;
  }
}

/** Also when the clock went back by as much. */
export const secondsSince = (since: string, now: string): number =>
  Math.abs(Temporal.Instant.from(since).until(now).total("seconds"));

/** `incomplete`: it does not say it of every item, and so it proves nothing. */
export function judge(
  items: readonly ContractItem[],
  contract: readonly string[],
): "met" | "unmet" | "incomplete" {
  if (!contract.every((id) => items.some((item) => item.id === id))) return "incomplete";
  return items.every(({ state }) => state === "met") ? "met" : "unmet";
}
