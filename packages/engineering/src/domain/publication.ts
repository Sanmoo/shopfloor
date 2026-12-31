import { delay, effectCheck } from "@factory/shared/retry";
import type { OccurrenceId } from "./change.ts";
import { type Fact, noAnswer, operatingConditionStopped } from "./fact.ts";

/** What a request brings. The same in every request of a publication, but for the two numbers. */
export type Asked = {
  readonly attempt: number;
  readonly request: number;
  /** The commit of the tip. null: the process publishes before there is one. */
  readonly version: string | null;
  readonly title: string | null;
  readonly body: string | null;
  /** The results that the process chose to show to the team. */
  readonly show: readonly (
    | { readonly kind: "text"; readonly title: string; readonly text: string }
    | { readonly kind: "alerts"; readonly alerts: readonly string[] }
  )[];
};

export type Details =
  /** What GitHub wrote. */
  | { readonly kind: "message"; readonly message: string }
  | { readonly kind: "reference"; readonly reference: string };
export type Told = { readonly fact: Fact; readonly details: Details | null };
/** `held`: what is missing did not leave. `refused` and `no-effect`: only another attempt sends it. `unresolved`: it may have left, and the calendar is over. */
type Final = { readonly kind: "held" | "refused" | "no-effect" | "unresolved" } & Told;
type Outcome = { readonly kind: "under-way" | "uncertain" } | Final;
/** `number` grows with each one of the publication. */
export type Answer = { readonly number: number } & Outcome;

export type Effect = {
  /** The calendar is counted from here. */
  readonly dueAt: string;
  /** How many places of the calendar went by: the first look, and then the steps. */
  readonly steps: number;
  /** One that may have reached GitHub, and nobody knows. `expected`: where the branch was, null when it did not exist. */
  readonly sending: { readonly expected: string | null } | null;
  readonly confirmedAt: string | null;
};

/** One realization of the operation "publish": at most one for each occurrence. */
export type Publication = OccurrenceId & {
  readonly unit: string;
  /** The last request. */
  readonly asked: Asked;
  readonly branch: Effect;
  /** The current one of each attempt, from the oldest to the newest. */
  readonly answers: readonly { readonly attempt: number; readonly answer: Answer }[];
};

/** How a step ended. */
export type End =
  | { readonly kind: "confirmed" }
  | { readonly kind: "uncertain" }
  /** Nothing left, and the next step looks again. `fact`: what kept it. */
  | { readonly kind: "waits"; readonly fact: Fact }
  /** The Installation is stopping: nothing was even looked at. */
  | { readonly kind: "withheld" }
  | ({ readonly kind: "held" } & Told)
  | ({ readonly kind: "refused" | "no-effect" } & Told);

/** The seconds from when an effect is due to its first look, and to each one of its steps. */
const calendar = effectCheck.steps.reduce(
  (places, seconds) => [...places, places.at(-1)! + seconds],
  [0],
);

const dueFrom = (dueAt: string): Effect => ({
  dueAt,
  steps: 0,
  sending: null,
  confirmedAt: null,
});

export const publicationId = ({ unit, run, position }: OccurrenceId & { readonly unit: string }) =>
  `${unit}/${run}/${position}`;

const prefix = "publication/";
/** In the work loop. */
export const objectOf = (id: string) => `${prefix}${id}`;
/** null: the object is not a publication. */
export const idIn = (object: string) =>
  object.startsWith(prefix) ? object.slice(prefix.length) : null;

const lastAnswer = ({ answers }: Publication): Answer => answers.at(-1)!.answer;
/** The one of an attempt. undefined: it never asked. */
export const answerTo = ({ answers }: Publication, attempt: number): Answer | undefined =>
  answers.find((each) => each.attempt === attempt)?.answer;

function answered(publication: Publication, outcome: Outcome): Publication {
  const { answers, asked } = publication;
  const { attempt } = asked;
  const answer = { ...outcome, number: (answers.at(-1)?.answer.number ?? 0) + 1 };
  const others = answers.filter((each) => each.attempt !== attempt);
  return { ...publication, answers: [...others, { attempt, answer }] };
}

const underWay = { kind: "under-way" } as const;

/** While GitHub still has to receive the branch, or to say whether it did. */
export const isGoingOn = (publication: Publication): boolean =>
  publication.branch.confirmedAt === null &&
  ["under-way", "uncertain"].includes(lastAnswer(publication).kind);

export const newPublication = (
  place: Pick<Publication, "unit" | "run" | "position">,
  asked: Asked,
  at: string,
): Publication => answered({ ...place, asked, branch: dueFrom(at), answers: [] }, underWay);

/** Whether the last answer lets somebody ask once more. Over one that may still arrive, it could leave twice. */
function mayFollow(publication: Publication, { attempt, request }: Asked): boolean {
  const { asked } = publication;
  const { kind } = lastAnswer(publication);
  if (request <= asked.request || attempt < asked.attempt) return false;
  return attempt === asked.attempt ? kind === "held" : kind === "refused" || kind === "no-effect";
}

/** Once more, or the next one. Only a new one begins another calendar. Throws if no answer allows it, or if what it publishes is not the same. */
export function requested(publication: Publication, next: Asked, at: string): Publication {
  const { asked, answers } = publication;
  const isSame =
    next.version === asked.version && next.title === asked.title && next.body === asked.body;
  if (!isSame) throw new Error(`${publicationId(publication)} was asked for with something else`);
  const isKnown = next.request <= asked.request;
  if (isKnown && answers.some(({ attempt }) => attempt === next.attempt)) return publication;
  if (!mayFollow(publication, next))
    throw new Error(
      `${publicationId(publication)}: the attempt ${next.attempt} cannot ask for it after "${lastAnswer(publication).kind}"`,
    );
  return answered({ ...publication, asked: next, branch: dueFrom(at) }, underWay);
}

const instantOf = ({ dueAt }: Effect, place: number) =>
  Temporal.Instant.from(dueAt).add({ seconds: calendar[place]! });
const isOver = (instant: Temporal.Instant, now: Temporal.Instant) =>
  Temporal.Instant.compare(instant, now) <= 0;

/** The place of the calendar that is due, or when the next one is. The ones that went by without the Controller count as one, the last. */
export function nextLook(
  effect: Effect,
  now: Temporal.Instant,
): { readonly place: number } | { readonly at: Temporal.Instant } {
  const { steps } = effect;
  const at = instantOf(effect, steps);
  const interval = delay(effectCheck, steps - 1) ?? 0;
  // More than the interval only if the clock went back.
  if (!isOver(at, now) && now.until(at).total("seconds") <= interval) return { at };
  const last = calendar.findLastIndex((_, place) => isOver(instantOf(effect, place), now));
  return { place: Math.max(steps, last) };
}

/** Recorded before it leaves. From here on, it may be there. */
export function attempted(publication: Publication, expected: string | null): Publication {
  const { branch } = publication;
  if (branch.sending !== null)
    throw new Error(`${publicationId(publication)}: nobody knows yet whether it already left`);
  return { ...publication, branch: { ...branch, sending: { expected } } };
}

/** Without an answer that changes, the number stays. */
const goesOn = (publication: Publication, kind: "under-way" | "uncertain") =>
  lastAnswer(publication).kind === kind ? publication : answered(publication, { kind });

/** This place of the calendar went by. After the clock went back, the ones that are left count from now. */
function stepped(effect: Effect, place: number, now: string): Effect {
  const instant = Temporal.Instant.from(now);
  const dueAt = isOver(instantOf(effect, place), instant)
    ? effect.dueAt
    : instant.subtract({ seconds: calendar[place]! }).toString();
  return { ...effect, dueAt, steps: place + 1 };
}

/** The look of this place of the calendar ended. */
export function looked(current: Publication, place: number, end: End, now: string): Publication {
  const branch = stepped(current.branch, place, now);
  const isLast = place + 1 === calendar.length;
  if (end.kind === "uncertain" || (end.kind === "withheld" && branch.sending !== null)) {
    const next = { ...current, branch };
    return isLast
      ? answered(next, { kind: "unresolved", fact: noAnswer, details: null })
      : goesOn(next, "uncertain");
  }
  const settled = { ...current, branch: { ...branch, sending: null } };
  if (end.kind === "confirmed")
    return goesOn({ ...settled, branch: { ...settled.branch, confirmedAt: now } }, "under-way");
  if (end.kind !== "waits" && end.kind !== "withheld") return answered(settled, end);
  const fact = end.kind === "waits" ? end.fact : operatingConditionStopped;
  return isLast
    ? answered(settled, { kind: "held", fact, details: null })
    : goesOn(settled, "under-way");
}

/** The last commit that the Factory confirmed in the branch of the unit, which every sending expects there. null: none yet. */
export function confirmedTip(publications: readonly Publication[]): string | null {
  const confirmed = publications.filter(({ branch }) => branch.confirmedAt !== null);
  const [last] = confirmed.toSorted((one, other) =>
    Temporal.Instant.compare(other.branch.confirmedAt!, one.branch.confirmedAt!),
  );
  return last?.asked.version ?? null;
}

/** Whether a sending of the unit ever left. A person may then have a commit over one of the Factory, also when nobody confirmed it. */
export const hasLeft = (publications: readonly Publication[]): boolean =>
  publications.some(
    ({ branch, answers }) =>
      branch.sending !== null ||
      answers.some(({ answer: { kind } }) => kind === "refused" || kind === "no-effect"),
  );
