import { type StatusCode, statusText } from "../texts/status.ts";
import { isRunDue, type Notice } from "./due.ts";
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
  const rows: readonly (readonly [holds: boolean, code: StatusCode])[] = [
    [outcome?.kind === "delivered", "delivered"],
    [status === "ended", "canceled"],
    [status === "ending", "canceling"],
    [isRestricted(work, "interrupted"), "interrupted"],
    [isAtWork && notices.every(({ code }) => code !== "progress-at-risk"), "running"],
    [notices.some(({ who }) => who !== "nobody"), "waits-person"],
    [restrictions.length > 0, "waits-reading"],
    [doing === "waits-quota", "waits-quota"],
    [isRunDue(work) || needsSlot, "queued"],
    [doing === "waits-checks", "waits-checks"],
    // Without a notice yet, a run that stopped does not wait for a review, and neither does one between two steps.
    [doing === "stopped", "waits-person"],
    [currentRun !== null, "running"],
  ];
  return rows.find(([holds]) => holds)?.[1] ?? "waits-review";
}

/** Of one that somebody told to go on. A run that gave its slot back to stop asks for another one first. */
export const resumedText = (work: Work): string =>
  work.shown.code === "running" && !doingOf(work).isAtWork
    ? statusText("queued", null)
    : work.shown.text;

/** With what the team reads of it now. `work` itself when that does not change. */
export function shownAs(work: Work, notices: readonly Notice[], now: string): Work {
  const code = codeOf(work, notices);
  const text = statusText(code, work.currentRun?.seen.until ?? null);
  const { shown } = work;
  if (shown.code === code && shown.text === text) return work;
  return { ...work, shown: { code, text, since: shown.code === code ? shown.since : now } };
}
