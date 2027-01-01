import { delay, effectCheck } from "@factory/shared/retry";
import type { Change, OccurrenceId } from "./change.ts";
import { absentAfterSending, type Fact, noAnswer, operatingConditionStopped } from "./fact.ts";
import type { Linked } from "./pull-request.ts";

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
type Done = {
  readonly kind: "done";
  readonly branch: string;
  readonly tip: string;
  readonly pullRequest: Pick<Linked, "number" | "url">;
};
type Outcome = { readonly kind: "under-way" | "uncertain" } | Final | Done;
/** `number` grows with each one of the publication. */
export type Answer = { readonly number: number } & Outcome;
type Answered = { readonly attempt: number; readonly answer: Answer };

/** One that may have reached GitHub, and nobody knows. */
type Sending = {
  readonly at: string;
  /** Where the branch was. null: it did not exist. */
  readonly expected: string | null;
  /** When the last reading of it ended, whatever it showed. */
  readonly lookedAt: string | null;
  /** Of a pull request: how many of the last steps, one after the other, showed all that there is without it. */
  readonly absences: number;
};
type Effect = {
  /** The calendar is counted from here. */
  readonly dueAt: string;
  /** How many places of the calendar went by: the first look, and then the steps. */
  readonly steps: number;
  readonly sending: Sending | null;
};

/** One realization of the operation "publish": at most one for each occurrence. */
export type Publication = OccurrenceId & {
  readonly unit: string;
  /** The last request. */
  readonly asked: Asked;
  readonly branch: Effect & { readonly confirmedAt: string | null };
  /** Due since the branch is confirmed. null: it is not yet. */
  readonly pullRequest: (Effect & { readonly linked: Linked | null }) | null;
  /** The team asked for one more reading, outside the calendar. */
  readonly isToCheck: boolean;
  /** The current one of each attempt, from the oldest to the newest. */
  readonly answers: readonly Answered[];
  /** What changed after somebody asked, and Execution still has to be told, in order. */
  readonly untold: readonly Answered[];
};
/** What is already on GitHub, when nothing is missing. */
export type Published = { readonly branch: string; readonly pullRequest: Linked };

/** How a look ended. */
export type End =
  /** The branch is there. */
  | { readonly kind: "confirmed" }
  /** And so is the pull request. */
  | ({ readonly kind: "linked" } & Published)
  /** It left, and nobody knows whether it arrived. */
  | { readonly kind: "uncertain" }
  /** The same, after a reading that says nothing. */
  | { readonly kind: "unread" }
  /** The same, after one that shows every pull request, and not this one. GitHub may only not show it yet. `since`: when it began. */
  | { readonly kind: "absent"; readonly since: string }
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

const dueFrom = (dueAt: string): Effect => ({ dueAt, steps: 0, sending: null });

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

/** To who asks now. */
function answered(publication: Publication, outcome: Outcome): Publication {
  const { answers, asked } = publication;
  const { attempt } = asked;
  const answer = { ...outcome, number: (answers.at(-1)?.answer.number ?? 0) + 1 };
  const others = answers.filter((each) => each.attempt !== attempt);
  return { ...publication, answers: [...others, { attempt, answer }] };
}
/** While nobody asks. */
function changed(publication: Publication, outcome: Outcome): Publication {
  const next = answered(publication, outcome);
  return { ...next, untold: [...next.untold, next.answers.at(-1)!] };
}
/** Without another kind of answer, the number stays. */
const goesOn = (publication: Publication, outcome: Outcome) =>
  lastAnswer(publication).kind === outcome.kind ? publication : changed(publication, outcome);
/** Execution knows the oldest one now. */
export const told = (publication: Publication): Publication => ({
  ...publication,
  untold: publication.untold.slice(1),
});

const underWay = { kind: "under-way" } as const;
const doneWith = ({ version }: Asked, { branch, pullRequest }: Published): Done => ({
  kind: "done",
  branch,
  tip: version!,
  pullRequest: { number: pullRequest.number, url: pullRequest.url },
});

/** What is missing: the branch, and only then the pull request. */
const effectIn = ({ branch, pullRequest }: Publication): Effect => pullRequest ?? branch;
const withEffect = (publication: Publication, change: Partial<Effect>): Publication =>
  publication.pullRequest
    ? { ...publication, pullRequest: { ...publication.pullRequest, ...change } }
    : { ...publication, branch: { ...publication.branch, ...change } };

/** While GitHub still has to receive something, or to say whether it did. */
export const isGoingOn = (publication: Publication): boolean =>
  publication.isToCheck || ["under-way", "uncertain"].includes(lastAnswer(publication).kind);
export const isOwing = ({ untold }: Publication): boolean => untold.length > 0;

export function newPublication(
  place: Pick<Publication, "unit" | "run" | "position">,
  asked: Asked,
  at: string,
  published: Published | null = null,
): Publication {
  const branch = { ...dueFrom(at), confirmedAt: null };
  const nothing = { pullRequest: null, isToCheck: false, answers: [], untold: [] };
  return answered(
    { ...place, asked, branch, ...nothing },
    published ? doneWith(asked, published) : underWay,
  );
}

/** Whether the last answer lets somebody ask once more. Over one that may still arrive, it could leave twice. */
function mayFollow(publication: Publication, { attempt, request }: Asked): boolean {
  const { asked } = publication;
  const { kind } = lastAnswer(publication);
  if (request <= asked.request || attempt < asked.attempt) return false;
  return attempt === asked.attempt ? kind === "held" : kind === "refused" || kind === "no-effect";
}

/**
 * Once more, or the next one. Only a new one begins another calendar, of what is still missing: a branch that was confirmed stays so. Throws if
 * no answer allows it, or if what it publishes is not the same.
 */
export function requested(
  publication: Publication,
  next: Asked,
  at: string,
  published: Published | null = null,
): Publication {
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
  return answered(
    withEffect({ ...publication, asked: next }, dueFrom(at)),
    published ? doneWith(next, published) : underWay,
  );
}

/** One more reading of what nobody knows. It sends nothing, and the calendar stays as it is. */
export const toCheck = (publication: Publication): Publication => ({
  ...publication,
  isToCheck: effectIn(publication).sending !== null,
});

const instantOf = ({ dueAt }: Effect, place: number) =>
  Temporal.Instant.from(dueAt).add({ seconds: calendar[place]! });
const isOver = (instant: Temporal.Instant, now: Temporal.Instant) =>
  Temporal.Instant.compare(instant, now) <= 0;

/** The place of the calendar that is due, or when the next one is. The ones that went by without the Controller count as one, the last. */
export function nextLook(
  publication: Publication,
  now: Temporal.Instant,
): { readonly place: number } | { readonly at: Temporal.Instant } {
  const effect = effectIn(publication);
  const { steps } = effect;
  const at = instantOf(effect, steps);
  const interval = delay(effectCheck, steps - 1) ?? 0;
  // More than the interval only if the clock went back.
  if (!isOver(at, now) && now.until(at).total("seconds") <= interval) return { at };
  const last = calendar.findLastIndex((_, place) => isOver(instantOf(effect, place), now));
  return { place: Math.max(steps, last) };
}

/** Recorded before it leaves. From here on, it may be there. */
export function attempted(
  publication: Publication,
  at: string,
  expected: string | null,
): Publication {
  if (effectIn(publication).sending !== null)
    throw new Error(`${publicationId(publication)}: nobody knows yet whether it already left`);
  return withEffect(publication, { sending: { at, expected, lookedAt: null, absences: 0 } });
}

/** This place of the calendar went by. After the clock went back, the ones that are left count from now. */
function stepped(effect: Effect, place: number, now: string): Partial<Effect> {
  const instant = Temporal.Instant.from(now);
  const dueAt = isOver(instantOf(effect, place), instant)
    ? effect.dueAt
    : instant.subtract({ seconds: calendar[place]! }).toString();
  return { dueAt, steps: place + 1 };
}

const isTheLast = ({ steps }: Effect) => steps === calendar.length;
const enoughAbsences = 3;
/** For how long GitHub may not show what it already created. */
const longestDelay = { minutes: 10 };

type Unknown = Extract<End, { readonly kind: "uncertain" | "unread" | "absent" }>;
type Withheld = Extract<End, { readonly kind: "withheld" }>;
const isUnknown = (end: End): end is Unknown =>
  end.kind === "uncertain" || end.kind === "unread" || end.kind === "absent";

/** With what a look that ended now showed. Only the steps count the absences. */
function lookedAgain(sending: Sending, end: Unknown | Withheld, isStep: boolean, now: string) {
  if (end.kind === "uncertain" || end.kind === "withheld") return sending;
  const absences = end.kind === "absent" ? sending.absences + 1 : 0;
  return { ...sending, lookedAt: now, absences: isStep ? absences : sending.absences };
}
/** Whether a pull request that a reading did not show was never created. */
const isProved = ({ at, absences }: Sending, since: string, isLast: boolean): boolean =>
  absences === enoughAbsences ||
  (isLast && isOver(Temporal.Instant.from(at).add(longestDelay), Temporal.Instant.from(since)));

/** After a look that did not settle what left. */
function stillUnknown(
  publication: Publication,
  end: Unknown | Withheld,
  isStep: boolean,
  now: string,
): Publication {
  const effect = effectIn(publication);
  const isLast = isTheLast(effect);
  const sending = lookedAgain(effect.sending!, end, isStep, now);
  if (end.kind === "absent" && isProved(sending, end.since, isLast)) {
    const why = { fact: absentAfterSending, details: null };
    return settled(publication, { kind: "no-effect", ...why }, now);
  }
  // Only a reading is what the team asked for.
  const isToCheck = publication.isToCheck && sending === effect.sending;
  return goesOn(
    withEffect({ ...publication, isToCheck }, { sending }),
    isLast ? { kind: "unresolved", fact: noAnswer, details: null } : { kind: "uncertain" },
  );
}

/** After a look that says what became of it, or when nothing left. */
function settled(current: Publication, end: Exclude<End, Unknown>, now: string) {
  const publication = withEffect({ ...current, isToCheck: false }, { sending: null });
  switch (end.kind) {
    case "confirmed":
      return goesOn(
        {
          ...publication,
          branch: { ...publication.branch, confirmedAt: now },
          pullRequest: { ...dueFrom(now), linked: null },
        },
        underWay,
      );
    case "linked": {
      const { branch, pullRequest } = publication;
      return changed(
        {
          ...publication,
          branch: { ...branch, confirmedAt: branch.confirmedAt ?? now },
          pullRequest: { ...(pullRequest ?? dueFrom(now)), linked: end.pullRequest },
        },
        doneWith(publication.asked, end),
      );
    }
    case "waits":
    case "withheld": {
      if (!isTheLast(effectIn(publication))) return goesOn(publication, underWay);
      const fact = end.kind === "waits" ? end.fact : operatingConditionStopped;
      return changed(publication, { kind: "held", fact, details: null });
    }
    case "held":
    case "refused":
    case "no-effect":
      return changed(publication, end);
  }
}

/** The look of this place of the calendar ended. `place`: null when it was outside it. */
export function looked(
  current: Publication,
  place: number | null,
  end: End,
  now: string,
): Publication {
  const effect = effectIn(current);
  const isStep = place !== null;
  const publication = isStep ? withEffect(current, stepped(effect, place, now)) : current;
  return isUnknown(end) || (end.kind === "withheld" && effect.sending !== null)
    ? stillUnknown(publication, end, isStep, now)
    : settled(publication, end, now);
}

const effectOf = (publication: Publication, type: "branch" | "pull-request") =>
  `${publicationId(publication)}/${type}`;
/** Whether it is one of the two things that the publication sends. */
export const hasEffect = (publication: Publication, effect: string): boolean =>
  effect === effectOf(publication, "branch") ||
  (publication.pullRequest !== null && effect === effectOf(publication, "pull-request"));
/** What left, and nobody knows what became of it. `nextAt`: null when only somebody goes on. */
export function pendingIn(publication: Publication) {
  const effect = effectIn(publication);
  const { sending } = effect;
  if (sending === null) return null;
  const type = publication.pullRequest ? "pull-request" : "branch";
  return {
    effect: effectOf(publication, type),
    type,
    since: sending.at,
    nextAt: isTheLast(effect)
      ? null
      : instantOf(effect, effect.steps).toString({ fractionalSecondDigits: 3 }),
    lastCheckedAt: sending.lookedAt,
  } as const;
}

/** The last commit that the Factory confirmed in the branch of the unit. By the order of the versions, and not by the hour: the clock may go back. null: none yet. */
export function confirmedTip(
  publications: readonly Publication[],
  { versions }: Pick<Change, "versions">,
): string | null {
  const confirmed = new Set(
    publications.flatMap(({ branch, asked }) => (branch.confirmedAt ? [asked.version] : [])),
  );
  return versions.findLast(({ tip }) => confirmed.has(tip))?.tip ?? null;
}

/** Whether a sending of the unit ever left. A person may then have a commit over one of the Factory, also when nobody confirmed it. */
export const hasLeft = (publications: readonly Publication[]): boolean =>
  publications.some(
    ({ branch, answers }) =>
      branch.sending !== null ||
      answers.some(({ answer: { kind } }) => kind === "refused" || kind === "no-effect"),
  );
