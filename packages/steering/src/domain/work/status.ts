import type { Block } from "../texts/block.ts";
import { goingOnText } from "../texts/reply.ts";
import { closedReviewText, heldText, type StatusCode, statusText } from "../texts/status.ts";
import { isLimitReached, isRunDue, type Notice } from "./due.ts";
import { goesOnAlone } from "./passing.ts";
import type { Seen } from "./run.ts";
import { isRestricted, knownRun, type Work } from "./work.ts";

/** What the current run is at. */
function doingOf(work: Work) {
  if (work.currentRun === null) return { doing: null, isAtWork: false, needsSlot: false };
  const { run, seen } = work.currentRun;
  const { allocation, need } = knownRun(work, run);
  const { doing } = seen;
  return {
    doing,
    isAtWork: allocation !== null || doing === "in-progress",
    needsSlot: need !== null,
  };
}

/** The first row that holds. */
function codeOf(work: Work, notices: readonly Notice[]): StatusCode {
  const { status, outcome, restrictions, currentRun } = work;
  const { doing, isAtWork, needsSlot } = doingOf(work);
  // A slot outlives the work in it: until what is there is saved, and for as long as it cannot be.
  const isOnlyKept =
    notices.some(({ code }) => code === "progress-at-risk") ||
    (doing === "stopped" && notices.length > 0);
  const rows: readonly (readonly [holds: boolean, code: StatusCode])[] = [
    [outcome?.kind === "delivered", "delivered"],
    [status === "ended", "canceled"],
    [status === "ending", "canceling"],
    [isRestricted(work, "interrupted"), "interrupted"],
    [isAtWork && !isOnlyKept, "running"],
    [notices.length > 0, "waits-person"],
    [restrictions.length > 0, "waits-reading"],
    [doing === "waits-quota", "waits-quota"],
    [isRunDue(work) || needsSlot, "queued"],
    [doing === "waits-checks", "waits-checks"],
    [doing === "stopped" && goesOnAlone(work), "waits-checks"],
    // Without a notice yet, a run that stopped does not wait for a review, and neither does one between two steps.
    [doing === "stopped", "waits-person"],
    [currentRun !== null, "running"],
  ];
  return rows.find(([holds]) => holds)?.[1] ?? "waits-review";
}

function textOf({ currentRun, isPullRequestClosed }: Work, code: StatusCode): string {
  if (code === "waits-review" && isPullRequestClosed) return closedReviewText;
  if (code === "waits-checks" && currentRun?.seen.doing === "stopped") return heldText;
  return statusText(code, currentRun?.seen.until ?? null);
}

/** With what the team reads of it now. `work` itself when that does not change. */
export function shownAs(work: Work, notices: readonly Notice[], now: string): Work {
  const code = codeOf(work, notices);
  const isReview = code === "waits-review";
  const text = textOf(work, code);
  const { shown } = work;
  if (shown.code === code && shown.text === text) return work;
  // It waits for something else since somebody closed the pull request, or reopened it.
  const isSame = shown.code === code && !isReview;
  return { ...work, shown: { code, text, since: isSame ? shown.since : now } };
}

/** What one is at that somebody told to go on. The evaluation, which is who looks for it, may still be to come. */
function stateAfter(work: Work, now: string): string {
  // The notice of before is over, and the next one is still to come.
  if (isLimitReached(work)) return statusText("waits-person", null);
  const { currentRun } = work;
  const isReleased =
    currentRun?.seen.doing === "stopped" && knownRun(work, currentRun.run).stops.length === 0;
  const seen = { ...currentRun?.seen, doing: "goes-on" } as Seen;
  const next = isReleased ? { ...work, currentRun: { ...currentRun, seen } } : work;
  const { shown } = shownAs(next, [], now);
  // A run that gave its slot back asks for another one first.
  const isQueued = shown.code === "running" && !doingOf(next).isAtWork;
  return isQueued ? statusText("queued", null) : shown.text;
}
/** What keeps it from going on, and another command solves. null: nothing. `ticket`: its reference. */
export const holdsIn = (work: Work, notices: Block["notices"], ticket: string): string | null =>
  work.status === "active" && work.restrictions.length + notices.length > 0
    ? goingOnText(work.restrictions, notices, { ticket, state: "" })
    : null;
/** What still holds it or, without anything, what it is at. `notices`: the ones that are still open. `ticket`: its reference. */
export const goingOn = (
  work: Work,
  notices: Block["notices"],
  { ticket, now }: { readonly ticket: string; readonly now: string },
): string => goingOnText(work.restrictions, notices, { ticket, state: stateAfter(work, now) });
