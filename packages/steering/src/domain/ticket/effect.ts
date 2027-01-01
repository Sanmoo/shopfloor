import { delay, effectCheck } from "@factory/shared/retry";
import type { Cancellation } from "../texts/cancellation.ts";
import type { Claim } from "../texts/claim.ts";
import type { LeftAtRisk } from "../texts/left-at-risk.ts";
import { later, secondsAfter } from "../trouble.ts";

/** What the Factory has to write in a ticket, with the facts of its text. */
export type Intention =
  | ({ readonly type: "claim" } & Claim)
  /** What it says is in the notice with the same identity. */
  | { readonly type: "notice" }
  /** A notice too, of a Work that is over: nothing else says it. */
  | ({ readonly type: "left-at-risk" } & LeftAtRisk)
  | { readonly type: "admission-label"; readonly label: string }
  | ({ readonly type: "cancellation" } & Cancellation)
  | { readonly type: "close" };

/** One reading of the comments, which may take more than one step. `from`: where the next page begins. */
export type Pass = { readonly startedAt: string; readonly from: string | null };

export type Effect = {
  /** Never repeated in the Installation. In a comment, it goes in the marker. */
  readonly id: string;
  readonly intention: Intention;
  /** When it became due. */
  readonly since: string;
  /** How many were taken, also the ones outside the calendar. */
  readonly steps: number;
  /** When it became due, or the last step ended. */
  readonly steppedAt: string;
  /** null: it stopped, and only a person asks for another step. */
  readonly nextAt: string | null;
  /** When the newest comment that was known before it became due was written. Its own is not older. */
  readonly readFrom: string | null;
  readonly pass: Pass | null;
  /**
   * The last sending that may have reached GitHub. `isAccepted`: GitHub said that it did. `absences`: how many readings in a row, after it,
   * reached the end and did not show the effect.
   */
  readonly sending: {
    readonly sentAt: string;
    readonly isAccepted: boolean;
    readonly absences: number;
  } | null;
  /** What GitHub said when it refused for good. */
  readonly refusal: string | null;
};

/** The first sending, and then the checks. */
const calendar = effectCheck.steps.length + 1;
const absencesNeeded = 3;
/** With the calendar over, one reading is enough, if GitHub had this long to show the effect. */
const secondsToShow = 10 * 60;

export const newEffect = (
  id: string,
  intention: Intention,
  { now, readFrom }: { readonly now: string; readonly readFrom: string | null },
): Effect => ({
  id,
  intention,
  since: now,
  steps: 0,
  steppedAt: now,
  nextAt: now,
  readFrom,
  pass: null,
  sending: null,
  refusal: null,
});

export const isComment = ({ intention: { type } }: Effect): boolean =>
  type !== "admission-label" && type !== "close";

/** A step ended. `notBefore`: GitHub asked for this wait. */
export function stepped(effect: Effect, now: string, notBefore: string | null = null): Effect {
  const seconds = delay(effectCheck, effect.steps);
  return {
    ...effect,
    steps: effect.steps + 1,
    steppedAt: now,
    nextAt: seconds === null ? null : later(secondsAfter(now, seconds), notBefore ?? now),
  };
}

/** It is over: the steps that were left would hear the same. */
export const refused = (effect: Effect, refusal: string, now: string): Effect => ({
  ...effect,
  refusal,
  steps: Math.max(effect.steps + 1, calendar),
  steppedAt: now,
  nextAt: null,
});

/** From here on, it may be in GitHub. */
export const attempted = (effect: Effect, now: string): Effect => ({
  ...effect,
  pass: null,
  refusal: null,
  sending: { sentAt: now, isAccepted: false, absences: 0 },
});

export const accepted = (effect: Effect): Effect => ({
  ...effect,
  sending: { ...effect.sending!, isAccepted: true },
});

/** After a reading that did not conclude, the ones in a row start over. */
export const unread = (effect: Effect): Effect => ({
  ...effect,
  sending: effect.sending && { ...effect.sending, absences: 0 },
});

/** A reading that began at `startedAt` reached the end, and did not show the effect. */
export const absent = (effect: Effect): Effect => ({
  ...effect,
  pass: null,
  sending: effect.sending && { ...effect.sending, absences: effect.sending.absences + 1 },
});

/**
 * What to do with an effect that a whole reading, begun at `startedAt`, did not show. `end`: GitHub accepted it, and later it was not
 * there: somebody undid it, and the Factory does not insist.
 */
export function afterAbsence(effect: Effect, startedAt: string): "send" | "read-again" | "end" {
  const { sending, steps } = effect;
  if (sending === null) return "send";
  const { sentAt, isAccepted, absences } = sending;
  // To repeat these leaves nothing twice in the ticket.
  if (!isComment(effect) && !isAccepted) return "send";
  const isProved =
    steps < calendar
      ? absences >= absencesNeeded
      : secondsAfter(sentAt, secondsToShow) <= startedAt;
  if (!isProved) return "read-again";
  return isAccepted ? "end" : "send";
}

/** The calendar is over, or GitHub refused: only a person asks for another step, and may have just done it. */
export const isStopped = ({ nextAt, steps }: Effect): boolean =>
  nextAt === null || steps >= calendar;
/** A comment that may have left so lately that nobody may send it again yet. */
export const mayAppear = (effect: Effect, now: string): boolean =>
  isComment(effect) &&
  effect.sending !== null &&
  !effect.sending.isAccepted &&
  secondsAfter(effect.sending.sentAt, secondsToShow) > now;

/** One more step for what stopped. It does not renew the calendar. */
export const askedAgain = (effect: Effect, now: string): Effect =>
  effect.nextAt === null ? { ...effect, nextAt: now } : effect;
