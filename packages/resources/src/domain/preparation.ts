import type { Images } from "../api/images.ts";
import type { ContractItem } from "../api/types.ts";
import type { Account, Image, Preparation, Sponsor } from "./image.ts";
import { untold } from "./informed.ts";
import { reasonOf, type Waiting } from "./reason.ts";

export type ObtainAnswer = Awaited<ReturnType<Images["obtain"]>>;

/** From the script until the object is usable. */
export const constructionSeconds = 30 * 60;

/** What the owner of the slot is told: it changes with each step that changes the answer. */
export const factOf = ({ number, state, step }: Preparation): string =>
  `${number}/${state === "under-way" ? step : state}`;
export const untoldOf = ({ preparation, told }: Image) => untold(told, factOf(preparation));
export const isUnsettled = (image: Image): boolean =>
  image.preparation.state === "under-way" || untoldOf(image).length > 0;

const reasonOfStep = { construct: "constructing", verify: "verifying" } as const;
export const waitFor = (
  { provider, preparation }: Image,
  waiting: Waiting | null = preparation.waiting,
): ObtainAnswer => ({
  kind: "wait",
  reason: reasonOf(waiting ?? reasonOfStep[preparation.step], provider),
});

function begin(number: number, account: Account, sponsor: Sponsor): Preparation {
  return {
    number,
    account,
    state: "under-way",
    step: "construct",
    sponsor,
    auxiliary: null,
    before: null,
    constructingSince: null,
    object: null,
    objects: [],
    snapshot: null,
    waiting: null,
  };
}

/** The next one to be registered is another. */
const withoutAuxiliary = (preparation: Preparation): Preparation => ({
  ...preparation,
  auxiliary: null,
  before: preparation.auxiliary ?? preparation.before,
});

/** The step begins again, in another auxiliary. What was saved in the one before may exist, and is never adopted. */
const adopt = (preparation: Preparation, sponsor: Sponsor): Preparation => ({
  ...withoutAuxiliary(preparation),
  sponsor,
  waiting: null,
  ...(preparation.step === "construct" ? { constructingSince: null, object: null } : {}),
});

const isIn = (one: Account, other: Account) =>
  one.project === other.project && one.region === other.region;

type Facts = {
  readonly provider: string;
  readonly recipe: string;
  readonly account: Account;
  readonly sponsor: Sponsor;
  readonly isWithheld: boolean;
  /** The owner has another sandbox that may still act. */
  readonly hasPrevious: boolean;
  /** Somebody carries the step: the slot is in force, and nothing ended the auxiliary. `waiting`: what holds that one. */
  readonly carried: { readonly waiting: Waiting | null } | null;
  /** The preparation whose object was just looked for, by its number. */
  readonly looked: { readonly number: number; readonly isThere: boolean } | null;
};

const isGone = ({ number }: Preparation, { looked }: Facts) =>
  looked?.number === number && !looked.isThere;

const serves = (preparation: Preparation, facts: Facts) =>
  !isGone(preparation, facts) && isIn(preparation.account, facts.account);

/** Without the object no auxiliary is born to verify it. */
const isUnread = ({ step, number }: Preparation, { looked }: Facts) =>
  step === "verify" && looked?.number !== number;

/** The one with the next number. The one before it, if there is one, goes on in the records. */
function renew(image: Image | undefined, facts: Facts) {
  const { account, sponsor } = facts;
  if (!image) return { preparation: begin(1, account, sponsor), former: [] };
  const { preparation: last, former } = image;
  const next = begin(last.number + 1, account, sponsor);
  if (!isGone(last, facts)) return { preparation: next, former: [...former, last] };
  // The auxiliary that verified it may still run.
  const { before } = withoutAuxiliary(last);
  return {
    preparation: { ...next, before },
    former: [...former, { ...last, state: "absent" } as const],
  };
}

/** Null: nobody carries its step. */
function goingOn(image: Image, { carried }: Facts) {
  const { state, waiting } = image.preparation;
  if (state === "ready") return { kind: "read" } as const;
  return carried && waitFor(image, carried.waiting ?? waiting);
}

/** What keeps a step from beginning. */
function hindranceOf({ isWithheld, hasPrevious }: Facts) {
  if (isWithheld) return "withheld";
  return hasPrevious ? "previous-not-ceased" : null;
}

/** `image`: what to record. `read`: only the provider knows whether the object is still there. */
export function obtain(
  image: Image | undefined,
  facts: Facts,
): { readonly image?: Image; readonly answer: ObtainAnswer | { readonly kind: "read" } } {
  const { provider, recipe, sponsor } = facts;
  const current = image && serves(image.preparation, facts) ? image : null;
  const answer = current && goingOn(current, facts);
  if (answer) return { answer };
  const hindrance = hindranceOf(facts);
  if (hindrance) return { answer: { kind: "wait", reason: reasonOf(hindrance) } };
  if (current && isUnread(current.preparation, facts)) return { answer: { kind: "read" } };
  const { preparation, former } = current
    ? { preparation: adopt(current.preparation, sponsor), former: current.former }
    : renew(image, facts);
  // Who asks hears it from the answer.
  const fact = factOf(preparation);
  const told = { execution: fact, engineering: fact };
  const next: Image = { provider, recipe, preparation, former, told };
  return { image: next, answer: waitFor(next) };
}

/** From its record on it counts as sent. */
export const sendObject = (preparation: Preparation, object: string): Preparation => ({
  ...preparation,
  object,
  objects: [...preparation.objects, object],
  waiting: null,
});

/** The provider refused to save it: there is nothing with that name. */
export const refuseObject = (preparation: Preparation, waiting: Waiting | null): Preparation => ({
  ...preparation,
  object: null,
  objects: preparation.objects.slice(0, -1),
  waiting,
});

export const construct = (preparation: Preparation, snapshot: string): Preparation => ({
  ...withoutAuxiliary(preparation),
  step: "verify",
  snapshot,
  waiting: null,
});

export const verify = (preparation: Preparation): Preparation => ({
  ...withoutAuxiliary(preparation),
  state: "ready",
  waiting: null,
});

/** The time of the construction ended. Also when the clock went back by as much. */
export const isLate = (since: string, now: string): boolean =>
  Math.abs(Temporal.Instant.from(since).until(now).total("seconds")) >= constructionSeconds;

/** Every item of the contract is in the report, and is met. */
export const isMet = (items: readonly ContractItem[], contract: readonly string[]): boolean =>
  items.every(({ state }) => state === "met") &&
  contract.every((id) => items.some((item) => item.id === id));
