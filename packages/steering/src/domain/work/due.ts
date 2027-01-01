import type { Spent } from "./run.ts";
import { type Balance, knownRun, reserved, seeking, spentOf, type Work } from "./work.ts";

/** Of what the ticket has open: what decides about a Work. `notice` (`a1`): null when no command mentions it. */
export type Notice = {
  readonly notice: string | null;
  readonly code: string;
  readonly who: "ticket" | "repository" | "installation" | "nobody";
  readonly openedAt: string;
};

/** Whether the Work needs a run that nobody began. What keeps it from beginning now does not matter. */
export const isRunDue = ({ status, currentRun, integration, isAttended }: Work): boolean =>
  status === "active" && currentRun === null && integration === null && !isAttended;

/** In micro dollars. */
const cent = 10_000;

/** Whole minutes and whole cents. It may be negative. */
const left = ({ minutes, costMicroUsd }: Balance, spent: Spent): Balance => ({
  minutes: Math.floor((minutes * 60 - spent.seconds) / 60),
  costMicroUsd: Math.floor((costMicroUsd - spent.costMicroUsd) / cent) * cent,
});

/** By every run, also the one that goes on. */
export function totalSpent(work: Work): Spent {
  const over = spentOf(work);
  const { spent } = work.currentRun?.seen ?? {};
  if (spent === undefined) return over;
  return {
    seconds: over.seconds + spent.seconds,
    costMicroUsd: over.costMicroUsd + spent.costMicroUsd,
    unknownMessages: over.unknownMessages + spent.unknownMessages,
  };
}

/** Without a current run, it is what the next one gets. */
export const balanceOf = (work: Work): Balance => left(work.limits, totalSpent(work));

const isEnough = ({ minutes, costMicroUsd }: Balance): boolean =>
  minutes >= 1 && costMicroUsd >= cent;

/** Only another limit lets it go on. One that spent everything, and has nothing else to begin, only waits for the review. */
export function isLimitReached(work: Work): boolean {
  if (work.currentRun === null) return isRunDue(work) && !isEnough(balanceOf(work));
  return knownRun(work, work.currentRun.run).stops.some(({ stop }) =>
    stop.causes.some(({ code }) => code === "reserve-exhausted"),
  );
}

/** Somebody fixed another limit for the whole Work. What the current run already spent is inside its reserve. */
export function limited(work: Work, limits: Balance): Work {
  const next = { ...work, limits };
  const { minutes, costMicroUsd } = left(limits, spentOf(work));
  const balance = { minutes: Math.max(0, minutes), costMicroUsd: Math.max(0, costMicroUsd) };
  const { reserve } = work.currentRun ?? {};
  const isSame =
    reserve?.minutes === balance.minutes && reserve.costMicroUsd === balance.costMicroUsd;
  return isSame ? next : reserved(next, balance);
}

/** What the Work asks for a slot for, with what is recorded. null: it does not compete for one. */
export function slotFor(work: Work, notices: readonly Notice[]): Work["seeks"] {
  const { status, restrictions, integration, currentRun, requestLostSince } = work;
  const isHeld = restrictions.length > 0 || notices.some(({ notice }) => notice !== null);
  if (status !== "active" || integration !== null || isHeld) return null;
  if (currentRun !== null)
    return knownRun(work, currentRun.run).need === null ? null : "environment";
  const mayBegin = isRunDue(work) && requestLostSince === null;
  return mayBegin && isEnough(balanceOf(work)) ? "run" : null;
}

/** What it asked a slot for may not hold any more: then it gives back what it got, and asks for nothing until it is evaluated. */
export const settled = (work: Work, notices: readonly Notice[]): Work =>
  work.seeks === slotFor(work, notices) ? work : seeking(work, null);
