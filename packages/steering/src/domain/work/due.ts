import type { Limit } from "../commands/command.ts";
import type { Spent } from "./run.ts";
import { type Balance, knownRun, reserved, seeking, spentOf, type Work } from "./work.ts";

/** Of what the ticket has open: what decides about a Work. `number`: null when no command mentions it. */
export type Notice = { readonly number: number | null; readonly code: string };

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

/** null: there is no such limit. */
export type Limits = { readonly [Name in keyof Balance]: number | null };
const keys = { minutes: "minutes", cost: "costMicroUsd" } as const;
/** The other limits stay. */
export const withLimits = <Any extends Limits>(limits: Any, added: readonly Limit[]): Any =>
  added.reduce((all, { limit, value }) => ({ ...all, [keys[limit]]: value }), limits);
export const limitIn = (limits: Limits, limit: Limit["limit"]): number | null =>
  limits[keys[limit]];

/** What nothing is left of, as Execution sees it. */
export const usedUp = (
  { seconds, costMicroUsd: cost }: Spent,
  { minutes, costMicroUsd }: Limits,
): readonly Limit["limit"][] => [
  ...(minutes !== null && seconds >= minutes * 60 ? (["minutes"] as const) : []),
  ...(costMicroUsd !== null && cost >= costMicroUsd ? (["cost"] as const) : []),
];

const lackingIn = ({ minutes, costMicroUsd }: Balance): readonly Limit["limit"][] => [
  ...(minutes < 1 ? (["minutes"] as const) : []),
  ...(costMicroUsd < cent ? (["cost"] as const) : []),
];
/** What the limit of the whole Work does not leave: for the run that goes on or, without one, for the next. */
export const lackingInAll = (work: Work): readonly Limit["limit"][] =>
  work.currentRun
    ? usedUp(work.currentRun.seen.spent, work.currentRun.reserve)
    : lackingIn(balanceOf(work));
/** Whether a run may begin with what is left. */
export const hasBalance = (work: Work): boolean => lackingIn(balanceOf(work)).length === 0;

/** Only another limit lets it go on. One that spent everything, and has nothing else to begin, only waits for the review. */
export function isLimitReached(work: Work): boolean {
  if (work.currentRun === null) return isRunDue(work) && !hasBalance(work);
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
  const isHeld = restrictions.length > 0 || notices.some(({ number }) => number !== null);
  if (status !== "active" || integration !== null || isHeld) return null;
  if (currentRun !== null)
    return knownRun(work, currentRun.run).need === null ? null : "environment";
  const mayBegin = isRunDue(work) && requestLostSince === null;
  return mayBegin && hasBalance(work) ? "run" : null;
}

/** What it asked a slot for may not hold any more: then it gives back what it got, and asks for nothing until it is evaluated. */
export const settled = (work: Work, notices: readonly Notice[]): Work =>
  work.seeks === slotFor(work, notices) ? work : seeking(work, null);
