import type { Cycle } from "../cycle.ts";
import { commandLine } from "../texts/command.ts";
import { type Reason, refusals, waits } from "../texts/entry.ts";
import { markerStart } from "../texts/publication.ts";
import { isDue, type Refusal, secondsAfter, type Trouble, troubled } from "../trouble.ts";
import { owing, readTo } from "./effects.ts";
import type { Fact, ForeignPullRequest } from "./observation.ts";
import { type Comment, recognize } from "./publication.ts";
import type { Binding, OpenUnit, Ticket } from "./ticket.ts";

/** What one evaluation of the entry found. */
export type Outcome = {
  /** null: nobody knows if the ones of before still hold. */
  readonly refusals: readonly Reason[] | null;
  readonly waits: Fact | null;
  /** The reading did not conclude. */
  readonly trouble: Trouble | null;
  /** What it says may change without another observation, and is asked again after each cycle. */
  readonly isOfCycle: boolean;
};

/** The ticket does not ask to enter any more, or what it was evaluated with changed. The next cycle shows it. */
export const nothingToEvaluate: Outcome = {
  refusals: [],
  waits: null,
  trouble: null,
  isOfCycle: true,
};
/** The last cycle does not say what the source has. */
export const unknownSource: Outcome = { ...nothingToEvaluate, refusals: null };
const refused = (all: readonly Reason[], isOfCycle = false): Outcome => ({
  refusals: all,
  waits: null,
  trouble: null,
  isOfCycle,
});

function waitIn({ effects, page }: Ticket, hasDefinition: boolean): Fact | null {
  if (!hasDefinition) return waits.definitionUnavailable;
  // The label that the Factory still removes would admit the ticket again, and nobody asked for it.
  const ofBefore = effects.find(({ intention }) => intention.type === "admission-label");
  if (ofBefore === undefined) return null;
  return ofBefore.nextAt === null
    ? waits.labelNotRemoved(ofBefore.refusal, commandLine(page.reference, "check"))
    : waits.labelBeingRemoved;
}

/** What is known without asking GitHub. null: nothing prevents the entry. */
export function obstacleIn(ticket: Ticket, hasDefinition: boolean): Outcome | null {
  const { delivered } = ticket;
  const wait = waitIn(ticket, hasDefinition);
  if (delivered === null && wait === null) return null;
  return {
    refusals: delivered === null ? null : [refusals.alreadyDelivered(delivered.url)],
    waits: wait,
    trouble: null,
    isOfCycle: wait !== null,
  };
}

/** `cycle`: of the Work that left something there, when it is its record that is damaged, and not GitHub that failed. */
export type Unread = Refusal & { readonly cycle?: number };

export function unread(ticket: Ticket, why: Unread, startedAt: string): Outcome {
  // An evaluation waits for no cycle.
  const attempt = { startedAt, next: startedAt, readAt: null };
  const trouble = troubled(ticket.evaluation?.trouble ?? null, why, attempt);
  const { cycle } = why;
  const { retryAt } = trouble;
  return {
    refusals: null,
    waits: cycle ? waits.previousUnread(cycle, retryAt) : waits.readingFailed(retryAt),
    trouble,
    isOfCycle: false,
  };
}

export const mostComments = 1000;

/** A Work that this Installation does not know was here. One that it knows, of another ticket, came with a transfer. */
export function isOfOtherHistory(
  comment: Comment,
  { publications }: Ticket,
  knowsUnit: (unit: string) => boolean,
): boolean {
  const found = recognize(comment, publications);
  if (found.kind !== "unregistered") return false;
  // The form of another Release still says that there was a Work.
  if (!/^<!-- factory:(?:claim|cancellation)\b/.test(comment.body)) return false;
  const unit = found.marker?.unit;
  return !unit || !knowsUnit(unit);
}

/** What the whole ticket says against its entry. null: nothing. */
export function refusalIn(whole: {
  readonly hasSubIssues: boolean;
  readonly foreignPullRequest: ForeignPullRequest | null;
  readonly hasOtherHistory: boolean;
  /** How many. */
  readonly comments: number;
}): Outcome | null {
  const { hasSubIssues, foreignPullRequest, hasOtherHistory, comments } = whole;
  const all: readonly Reason[] = [
    ...(hasOtherHistory ? [refusals.otherHistory] : []),
    ...(hasSubIssues ? [refusals.hasSubIssues] : []),
    ...(foreignPullRequest ? [refusals.claimedByPullRequest(foreignPullRequest)] : []),
    ...(comments > mostComments ? [refusals.tooManyComments] : []),
  ];
  return all.length > 0 ? refused(all) : null;
}

/** What a canceled Work of the ticket left on GitHub, as it is now. */
export type Previous = {
  readonly cycle: number;
  /** Nobody knows whether a branch, or a pull request, that it sent is there. */
  readonly isUncertain: boolean;
  /** null: nothing that matters to another Work. `since`: in `undetermined`, when somebody saw that it was merged. */
  readonly pullRequest: {
    readonly url: string;
    readonly state: "open" | "integrated" | "undetermined";
    readonly since: string;
  } | null;
};
/** For so long, Engineering may still find out by itself where one was merged. */
const mostSecondsUndetermined = 30 * 60;

/** What one Work left that is in the way of another one. */
function leftBy({ cycle, isUncertain, pullRequest }: Previous, now: string) {
  const reasons = isUncertain ? [refusals.previousUncertain(cycle)] : [];
  if (pullRequest === null) return { reasons, wait: null };
  const { url, state, since } = pullRequest;
  if (state === "open")
    return { reasons: [...reasons, refusals.previousOpen({ cycle, url })], wait: null };
  return secondsAfter(since, mostSecondsUndetermined) <= now
    ? { reasons: [...reasons, refusals.previousUnknown({ cycle, url })], wait: null }
    : { reasons, wait: waits.previousUndetermined(cycle) };
}

/** What is in the way of another Work, all of it together. null: nothing. `body`: of the ticket, or null when only what the others left is asked again. */
export function obstacleLeft(
  all: readonly Previous[],
  body: string | null,
  now: string,
): Outcome | null {
  const delivery = all.find(({ pullRequest }) => pullRequest?.state === "integrated");
  // The others do not matter any more.
  if (delivery) return refused([refusals.alreadyDelivered(delivery.pullRequest!.url)], true);
  const left = all.map((previous) => leftBy(previous, now));
  const reasons = left.flatMap((each) => each.reasons);
  const wait = left.find((each) => each.wait)?.wait ?? null;
  const marked = body?.startsWith(markerStart)
    ? [refusals.reservedMarker(body.split(/\r?\n/, 1)[0]!)]
    : [];
  // The marker only changes together with the ticket.
  const isOfCycle = reasons.length > 0 || wait !== null;
  return isOfCycle || marked.length > 0
    ? { ...refused([...marked, ...reasons], isOfCycle), waits: wait }
    : null;
}

const ofPrevious: ReadonlySet<string> = new Set([
  "already-delivered",
  "previous-pr-open",
  "previous-publish-uncertain",
  "previous-integration-unknown",
  "integration-undetermined",
]);
/** Whether, since the last evaluation, only what other Works left may have changed: the rest of the ticket does not have to be read again. */
export function isHeldByPrevious(
  { evaluation, observations }: Ticket,
  definition: string | null,
): boolean {
  if (evaluation?.observation !== observations || evaluation.definition !== definition)
    return false;
  const found = [...evaluation.refusals, ...(evaluation.waits ? [evaluation.waits] : [])];
  return found.every(({ code }) => ofPrevious.has(code));
}

/** The label is not of the text that is there. Only without the others: they ask not to touch it. `account`: who changed the text, or null when nobody knows since when the label is there. */
export const outdated = (account: string | null, label: string): Outcome =>
  // Who takes the label away and puts it back in seconds changes nothing that a cycle sees.
  refused([refusals.changedAfterLabel(account, label)], true);

/** What was there when an evaluation began. */
export type Basis = {
  readonly observation: number;
  /** The version that the last cycle saw. */
  readonly definition: string | null;
  /** When the last cycle ended. */
  readonly cycle: string | null;
  readonly at: string;
};

/** The same reason, in a row, is one episode: it keeps the instant when it began. */
export function evaluated(ticket: Ticket, outcome: Outcome, basis: Basis): Ticket {
  const before = ticket.evaluation?.refusals ?? [];
  const sinceOf = (code: string) => before.find((one) => one.code === code)?.since ?? basis.at;
  return {
    ...ticket,
    evaluation: {
      ...basis,
      cycle: outcome.isOfCycle ? basis.cycle : null,
      refusals:
        outcome.refusals?.map((reason) => ({ ...reason, since: sinceOf(reason.code) })) ?? before,
      waits: outcome.waits,
      trouble: outcome.trouble,
    },
  };
}

export const asksNow = ({ asksToEnter, open }: Ticket): boolean => asksToEnter && open === null;

/** When the entry is evaluated again: now, at an instant, or, with null, only after something changes. */
export function evaluationAt(
  { evaluation, observations }: Ticket,
  { definition, endedAt }: Cycle,
  now: string,
): string | null {
  if (evaluation === null) return now;
  const { trouble, at } = evaluation;
  if (trouble) return isDue(trouble, now, at) ? now : trouble.retryAt;
  const isAsBefore =
    evaluation.observation === observations &&
    evaluation.definition === definition &&
    (evaluation.cycle === null || evaluation.cycle === endedAt);
  return isAsBefore ? null : now;
}

/** From `was`, which was evaluated, nothing changed that the evaluation looked at. */
export const mayStillEnter = (ticket: Ticket, was: Ticket): boolean =>
  asksNow(ticket) && ticket.observations === was.observations && obstacleIn(ticket, true) === null;

/** `observation` and `page` are of the reading that was evaluated. `readTo`: when the newest comment was written, or null without any. */
export type Admission = Pick<Ticket, "observation" | "page"> & {
  readonly binding: Binding;
  readonly request: OpenUnit["request"];
  readonly readTo: string | null;
};
/** What the Installation gives to nobody else. */
export type Drawn = {
  readonly unit: string;
  /** The order of admission. */
  readonly sequence: number;
  readonly draw: () => string;
};

/** Opens the next cycle of the ticket, with its claim to be written. */
export function admitted(
  ticket: Ticket,
  { observation, page, binding, request, readTo: newest }: Admission,
  { unit, sequence, draw }: Drawn,
  now: string,
): Ticket {
  const cycle = ticket.cycles + 1;
  // What the last cycle saw may not authorize what was read after it: it would withdraw the unit at once.
  const next = {
    ...readTo(ticket, newest),
    observation,
    page,
    observations: ticket.observations + 1,
    cycles: cycle,
    open: { unit, cycle, sequence, binding, request, withdrawal: null },
    evaluation: null,
  };
  const claim = {
    type: "claim",
    cycle,
    unit,
    readAt: request.readAt,
    label: binding.label,
  } as const;
  return owing(next, [claim], { draw, now });
}
