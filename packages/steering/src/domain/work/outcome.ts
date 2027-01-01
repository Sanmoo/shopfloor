import { quoted } from "../texts/parts.ts";
import { withoutRegistration } from "./debts.ts";
import { failing, type Refusal } from "./start.ts";
import { shownAs } from "./status.ts";
import {
  canceled,
  decided,
  isMerged,
  levelled,
  type Merge,
  owing,
  restricted,
  type Work,
} from "./work.ts";

/** Its pull request is where it had to get to: the Work is done, whoever merged it, also if it had been canceled. */
function delivered(work: Work, { pullRequest }: Merge, now: string): Work {
  const text = `o PR #${pullRequest} foi integrado em ${quoted(work.base)}`;
  const outcome = { kind: "delivered", cause: { code: "integrated", text } } as const;
  if (work.status !== "ended") return decided(work, outcome);
  return owing(shownAs({ ...work, outcome }, [], now), { to: "ticket", kind: "outcome" });
}

/** Its own pull request was merged. */
export function mergeSeen(
  work: Work,
  integration: NonNullable<Work["integration"]>,
  now: string,
): Work {
  // It was merged once: what was proved of it does not change.
  if (isMerged(work)) return work;
  const next = { ...work, integration };
  if (integration === "undetermined")
    return work.status === "active"
      ? levelled(restricted(next, "checking-integration", now))
      : next;
  return integration.branch === null ? delivered(next, integration, now) : levelled(next);
}

export const isDelivered = ({ outcome }: Work): boolean => outcome?.kind === "delivered";

/** Nothing acts for it: each run told its end, with what became of the work of its agents. It was saved, or it is known that it was not. */
export const isStill = ({ start, runs }: Work): boolean =>
  start === null && runs.every(({ ending }) => ending !== null);

/** An agent of it could not save everything. Whether that is still so, only Engineering knows. */
export const isRetaining = ({ runs }: Work): boolean =>
  runs.some(({ ending }) => ending !== null && ending.retained !== null);

/** Whether its end waits for a reading of the pull requests of the ticket. The last one begins with nothing acting any more. */
export const awaitsReading = (work: Work): boolean =>
  work.closing !== null ||
  (work.status === "ending" &&
    work.outcome!.kind === "canceled" &&
    work.registration === "done" &&
    isStill(work));

/** While nobody knows whether Engineering has the unit, nobody would tell it that the unit ended. */
const mayEnd = (work: Work): boolean =>
  work.status === "ending" && isStill(work) && work.registration !== "asked";

/** The last step of a Work whose outcome is decided. Nobody looks at it any more to say how it is. */
export function ended(work: Work, endedAt: string): Work {
  const { registration } = work;
  if (!mayEnd(work)) throw new Error("the Work cannot end yet");
  const over = shownAs(
    { ...work, status: "ended", endedAt, failed: null, unreadSince: null },
    [],
    endedAt,
  );
  const told = owing(over, { to: "ticket", kind: "outcome" });
  return registration === "done"
    ? owing(told, { to: "engineering", kind: "unit-ended", endedAt })
    : told;
}

/** What follows by itself from a decided outcome. `work` when it still waits for somebody. */
export function concluded(work: Work, now: string): Work {
  const { status, start, registration, debts } = work;
  if (status !== "ending") return work;
  if (registration === "asked" && start === null)
    return debts.queue.some(({ kind }) => kind === "registration")
      ? work
      : owing(work, { to: "engineering", kind: "registration" });
  return mayEnd(work) && !awaitsReading(work) ? ended(work, now) : work;
}

/** Engineering answered that it does not have the unit: nobody has to tell it the end. */
export const notRegistered = (work: Work): Work =>
  work.registration === "asked"
    ? { ...work, registration: "none", debts: withoutRegistration(work.debts) }
    : work;

/** One reading of the pull requests of the ticket. What was merged is already in each Work. */
export type Look = {
  /** Nothing acted for the Work when it began. */
  readonly isLast: boolean;
  /** Why it does not say what became of all of them. null: it does. */
  readonly refusal: NonNullable<Refusal> | null;
};
/** How many in a row may say nothing before a cancellation ends without them. If it was a delivery, that is heard later. */
const mostReadings = 5;

export function looked(work: Work, { isLast, refusal }: Look, now: string): Work {
  if (!awaitsReading(work)) return work;
  if (refusal !== null) {
    const next = failing(work, "integration", refusal, now);
    const isEnough = work.closing === null && next.failed!.failures >= mostReadings;
    return isEnough ? ended(next, now) : next;
  }
  const next = work.closing === null ? work : canceled(work, work.closing);
  return isLast && mayEnd(next) ? ended(next, now) : next;
}
