import type { Cycle } from "../cycle.ts";
import { type Reason, refusals, waits } from "../texts/entry.ts";
import { markerStart } from "../texts/publication.ts";
import { isDue, type Refusal, type Trouble, troubled } from "../trouble.ts";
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

function waitIn({ effects }: Ticket, hasDefinition: boolean): Fact | null {
  if (!hasDefinition) return waits.definitionUnavailable;
  // The label that the Factory still removes would admit the ticket again, and nobody asked for it.
  const isOfBefore = effects.some(({ intention }) => intention.type === "admission-label");
  return isOfBefore ? waits.labelBeingRemoved : null;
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

export function unread(ticket: Ticket, why: Refusal, startedAt: string): Outcome {
  // An evaluation waits for no cycle.
  const attempt = { startedAt, next: startedAt };
  const trouble = troubled(ticket.evaluation?.trouble ?? null, why, attempt);
  return {
    refusals: null,
    waits: waits.readingFailed(trouble.retryAt),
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
  readonly body: string;
}): Outcome | null {
  const { hasSubIssues, foreignPullRequest, hasOtherHistory, comments, body } = whole;
  const all: readonly Reason[] = [
    ...(hasOtherHistory ? [refusals.otherHistory] : []),
    ...(hasSubIssues ? [refusals.hasSubIssues] : []),
    ...(foreignPullRequest ? [refusals.claimedByPullRequest(foreignPullRequest)] : []),
    ...(comments > mostComments ? [refusals.tooManyComments] : []),
  ];
  if (all.length > 0) return refused(all);
  if (!body.startsWith(markerStart)) return null;
  return refused([refusals.reservedMarker(body.split(/\r?\n/, 1)[0]!)]);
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
