import type {
  DamagedWork,
  KnownWork,
  Queue,
  WorkOutcome,
  WorkStep,
  WorkSummary,
} from "../../api/work-situation.ts";
import type { Written } from "../commands/command.ts";
import { restrictionTexts } from "../texts/status.ts";
import { isStoppingFact, stepFacts, unreadReviewText, waitFacts } from "../texts/situation.ts";
import type { Fact } from "../ticket/observation.ts";
import { later, minutesUntil, secondsAfter } from "../trouble.ts";
import { balanceOf, isRunDue, type Notice } from "./due.ts";
import { type Due, type FailedStep, knownRun, type Work } from "./work.ts";

/** Until its end, a cancellation may still turn into a delivery. What was delivered stays so. */
export function outcomeShown({ outcome, status, endedAt, shown }: Work): WorkOutcome | null {
  if (outcome === null) return null;
  if (outcome.kind === "delivered") return { ...outcome, at: shown.since };
  return status === "ended" ? { ...outcome, at: endedAt! } : null;
}

const restrictionFact = ({ code }: Work["restrictions"][number]): Fact => ({
  code,
  text: restrictionTexts[code],
});
export const restrictionsShown = ({ restrictions }: Work): KnownWork["restrictions"] =>
  restrictions.map((restriction) => ({
    ...restrictionFact(restriction),
    since: restriction.since,
  }));

/** Nothing is left of a limit that somebody made smaller than what was spent. */
export function balanceShown(work: Work): KnownWork["balance"] {
  const { minutes, costMicroUsd } = balanceOf(work);
  return { minutes: Math.max(0, minutes), costMicroUsd: Math.max(0, costMicroUsd) };
}

/** What a person may ask of a whole Work. */
export const workForms = [
  "interrupt",
  "resume",
  "cancel",
  "limit minutes <n>",
  "limit cost <n>",
] as const satisfies readonly Written[];

/** For so long, nobody reads a pull request without anything being wrong: the longest wait of Engineering is half of it. */
const mostSecondsUnread = 30 * 60;
/**
 * What to say of a Work that waits for the review, when nobody reads its pull request any more. null: what is recorded. `since`: when this Controller
 * started, or the Work came to wait, if that was later: before that, nobody had to read it.
 */
export const unreadReview = (readAt: string | null, since: string, now: string): string | null =>
  secondsAfter(later(readAt ?? since, since), mostSecondsUnread) < now
    ? unreadReviewText(readAt)
    : null;

/** What keeps a Work from going on for now. `since`: of the first of these failures. */
export type FailingStep = KnownWork["steps"][number] & { readonly since: string };
/** It stopped, or it failed too many times to be a passing thing. */
export const isStuck = ({ failures, nextAt }: FailingStep): boolean =>
  nextAt === null || failures >= 5;

function factOf({ step, code, reason }: FailedStep): Fact {
  switch (code) {
    case "conflict":
      return stepFacts.conflict(step);
    case "undetermined":
      return stepFacts.undetermined(step);
    case "inconclusive":
      return stepFacts.inconclusive(step);
    case "unreadable":
      return stepFacts.unread(step);
    case null:
      return reason === null ? stepFacts.inconclusive(step) : stepFacts.internalFailure(step);
    default:
      return stepFacts.refused(step, code);
  }
}

/** Another module has a damaged record of it, and is asked again every minute. Nobody counts how many times. */
const unreadStep = (since: string, now: string): FailedStep => ({
  step: "read-change",
  failures: 1 + Math.max(0, Math.floor(minutesUntil(since, now))),
  since,
  retryAt: secondsAfter(now, 60),
  code: "unreadable",
  reason: null,
});
/** One that is being canceled does not try again what was to take it to a run. */
export const isGivenUp = ({ status, start, failed }: Work): boolean =>
  status !== "active" && start === null && failed?.step !== "integration";
const failedSteps = (work: Work, now: string): readonly FailedStep[] => [
  ...(work.failed && !isGivenUp(work) ? [work.failed] : []),
  ...(work.unreadSince ? [unreadStep(work.unreadSince, now)] : []),
];

/** What others answered instead of doing their part. */
export const stepsShown = (work: Work, now: string): readonly FailingStep[] =>
  failedSteps(work, now).map((failed) => {
    const { step, failures, since, retryAt } = failed;
    return { step, failures, since, nextAt: retryAt, fact: factOf(failed) };
  });

/** One that broke. The work loop tries it again. */
export const brokenStep = (
  step: WorkStep,
  {
    times,
    firstAt: since,
    nextAt,
  }: { readonly times: number; readonly firstAt: string; readonly nextAt: string },
): FailingStep => ({
  step,
  failures: times,
  since,
  nextAt,
  fact: stepFacts.internalFailure(step),
});

/** Which step it is that somebody hears of this. */
export function stepOf(due: Due): WorkStep {
  switch (due.kind) {
    case "registration":
      return "register-unit";
    case "unit-ended":
      return due.to === "engineering" ? "end-unit" : "end-run-unit";
    case "end-allocation":
      return "release-slot";
    // To tell the ticket how it ended, the Factory first asks what Engineering has of it.
    case "outcome":
      return "read-change";
    case "level":
    case "reserve":
    case "environment":
    case "check-again":
    case "block":
      return due.kind;
  }
}
/** The one that the run on its way is at. */
export const stepOfStart = ({ start, registration }: Work): WorkStep => {
  if (start!.request !== null) return "start-run";
  return registration === "done" ? "read-change" : "register-unit";
};

/** What is known around a Work that waits to begin. */
export type Line = {
  /** 1 is the first one that may ask for a slot now. null: it may not. */
  readonly position: number | null;
  /** The first one, as the team knows it: `acme/app#41 w1`. */
  readonly first: string;
  readonly notices: readonly Notice[];
  /** The reference of the ticket. */
  readonly ticket: string;
  readonly isStopping: boolean;
  /** This Controller started, and no run begins before it reads the tickets. */
  readonly isBlind: boolean;
  /** What broke in the work loop on the way to its run. */
  readonly broken: FailingStep | undefined;
  readonly now: string;
};

/** The run is still to get the environment that goes with its new slot: nobody uses the one of before any more. */
const isOffered = ({ debts }: Work): boolean =>
  debts.queue.some(({ kind }) => kind === "environment");
const isPreviousEnding = (work: Work): boolean =>
  (!isOffered(work) && work.runs.some(({ allocation }) => allocation !== null)) ||
  work.debts.queue.some(({ kind }) => kind === "end-allocation") ||
  work.slot?.refusal === "owner-ending";

function waitsFor(work: Work, line: Line): Fact | null {
  const { restrictions, slot } = work;
  const notice = line.notices.find(({ number }) => number !== null);
  // The one of the integration does not keep a run from beginning, and one whose time has come is tried at once.
  const failed =
    stepsShown(work, line.now).find(
      ({ step, nextAt }) => step !== "integration" && (nextAt === null || nextAt > line.now),
    ) ?? line.broken;
  const rows: readonly (readonly [holds: boolean, fact: () => Fact])[] = [
    [restrictions.length > 0, () => restrictionFact(restrictions[0]!)],
    [notice !== undefined, () => waitFacts.noticeOpen(notice!.number!)],
    [isPreviousEnding(work), () => waitFacts.previousEnding],
    [failed !== undefined, () => waitFacts.stepFailed(failed!.step, failed!.nextAt, line.ticket)],
    [line.isStopping || slot?.refusal === "withheld", () => isStoppingFact],
    [line.isBlind, () => waitFacts.ticketsUnread],
    [slot?.refusal === "not-configured", () => waitFacts.configurationUnavailable],
    [(line.position ?? 0) > 1, () => waitFacts.behind(line.first)],
    [slot?.refusal === "no-slot", () => waitFacts.slot],
  ];
  return rows.find(([holds]) => holds)?.[1]() ?? null;
}

/** null: nothing is to begin in it, or it has its slot already, and nothing holds it. */
export function queueOf(work: Work, line: Line): Queue | null {
  const { currentRun } = work;
  const needsSlot = currentRun !== null && knownRun(work, currentRun.run).need !== null;
  if (!isRunDue(work) && !needsSlot) return null;
  const why = waitsFor(work, line);
  const hasSlot = work.start !== null || isOffered(work);
  return hasSlot && why === null ? null : { position: line.position, waitsFor: why };
}

/** Since when it waits for somebody. null: it does not. */
export function needsPersonSince(work: WorkSummary | DamagedWork): string | null {
  // Nobody knows whether it does, and somebody has to look at it. It goes first.
  if ("unreadable" in work) return "";
  const { status, notices, retainedSince } = work;
  const isWaiting = status.code === "interrupted" || status.code === "waits-review";
  return retainedSince ?? notices[0]?.openedAt ?? (isWaiting ? status.since : null);
}
