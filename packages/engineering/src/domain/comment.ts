import { delay, effectCheck } from "@factory/shared/retry";
import type { Change } from "./change.ts";
import { bytesOf, commentOf, type Content } from "./comment-text.ts";
import { secondsAfter } from "./cycle.ts";
import { commentFacts, type Fact } from "./fact.ts";
import type { Merge } from "./merge.ts";
import type { OwnPullRequest } from "./own-pull-request.ts";
import type { Asked, Publication } from "./publication.ts";

/** One of the comments of a pull request. `node`, `number`: what GitHub never changes. */
export type Written = { readonly node: string; readonly number: string; readonly body: string };

/** The only one that the Factory keeps in the pull request of a unit. */
export type Comment = {
  /** In the marker. null: nothing ever left. */
  readonly id: string | null;
  /** What Steering says of the Work. null: nothing yet. */
  readonly block: { readonly version: number; readonly text: string } | null;
  /** What there was to say when the unit ended. null: it goes on. */
  readonly atEnd: { readonly show: Asked["show"]; readonly merge: Merge | null } | null;
  /** The block that is accepted after the end already came. */
  readonly hasLastBlock: boolean;
  readonly linked: Omit<Written, "body"> | null;
  /** The last writing that is surely there. `at`: when it says that it was written. `body`: as GitHub gave it back. */
  readonly confirmed: { readonly at: string; readonly sent: string; readonly body: string } | null;
  /** When the Factory last found there what somebody else wrote. */
  readonly editedAt: string | null;
  /** How many were confirmed. */
  readonly writes: number;
  /** How many looks there were since the last writing, and when the last one ended. */
  readonly steps: number;
  readonly steppedAt: string | null;
  /** The one that may be there, and nobody knows. `absences`: how many looks, one after the other, did not show it. */
  readonly sending: {
    readonly at: string;
    readonly body: string;
    readonly absences: number;
  } | null;
  /** The Factory does not write any more by itself. */
  readonly blocked: { readonly at: string; readonly code: keyof typeof commentFacts } | null;
  /** The team asked for one more look. */
  readonly isToCheck: boolean;
  /** Of a unit that ended: nothing is left to do, with the outcome of the merge, or for as long as nobody knows it. */
  readonly rest: "with-outcome" | "without-outcome" | null;
};
export const noComment: Comment = {
  id: null,
  block: null,
  atEnd: null,
  hasLastBlock: false,
  linked: null,
  confirmed: null,
  editedAt: null,
  writes: 0,
  steps: 0,
  steppedAt: null,
  sending: null,
  blocked: null,
  isToCheck: false,
  rest: null,
};

/** What the other records of the unit have. `publications`: all of them, from the oldest to the newest. */
export type Around = {
  readonly change: Pick<Change, "base" | "endedAt">;
  readonly own: OwnPullRequest;
  readonly publications: readonly Publication[];
};

const prefix = "comment/";
/** In the work loop. */
export const objectOf = (unit: string) => `${prefix}${unit}`;
/** null: the object is not a comment. */
export const unitIn = (object: string) =>
  object.startsWith(prefix) ? object.slice(prefix.length) : null;

const showOf = (publications: readonly Publication[]) => publications.at(-1)?.asked.show ?? [];
const outcomeOf = ({ own }: Pick<Around, "own">) => own.linked?.merge?.outcome ?? null;

/** What it has to say now. After the end, only the outcome of the merge is new. null: there is nowhere to say it, or nobody kept what it was. */
function contentOf(comment: Comment, around: Around): Content | null {
  const { change, own, publications } = around;
  if (own.linked === null) return null;
  const { block, editedAt, atEnd } = comment;
  const now = { show: showOf(publications), merge: own.linked.merge };
  const known = change.endedAt === null ? now : atEnd;
  if (known === null) return null;
  const { show } = known;
  const merge = outcomeOf(around) ? own.linked.merge : known.merge;
  return { base: change.base, block: block && block.text, merge, editedAt, show };
}

/** What is to be written. null: what is there says it all. */
export function bodyFor(
  unit: string,
  id: string,
  comment: Comment,
  around: Around,
  at: string,
): string | null {
  const content = contentOf(comment, around);
  if (content === null) return null;
  const { confirmed } = comment;
  const isSaid =
    confirmed !== null && commentOf(unit, comment.id!, content, confirmed.at) === confirmed.sent;
  return isSaid ? null : commentOf(unit, id, content, at);
}

/** Somebody has to look at it. */
export function isDue(unit: string, comment: Comment, around: Around): boolean {
  if (comment.blocked !== null || contentOf(comment, around) === null) return false;
  if (comment.sending !== null || comment.isToCheck) return true;
  return bodyFor(unit, "", comment, around, "1970-01-01T00:00:00Z") !== null;
}
const restOf = (around: Around) => (outcomeOf(around) ? "with-outcome" : "without-outcome");
/** Nothing is left to do after the end, and nobody kept it yet. */
export const isToRest = (comment: Comment, around: Around): boolean =>
  around.change.endedAt !== null && comment.rest !== restOf(around);
export const rested = (comment: Comment, around: Around): Comment => ({
  ...comment,
  rest: restOf(around),
});

/** The unit ends now: nothing else that comes is to be said, but for the outcome of the merge and one more block. */
export const endedWith = (comment: Comment, { own, publications }: Around): Comment => ({
  ...comment,
  atEnd: { show: showOf(publications), merge: own.linked?.merge ?? null },
  rest: null,
});

const longestBlock = 4000;
const markerStart = "<!-- factory:";
type Refusal = "unit-ended" | "not-newer" | "too-long" | "reserved-marker";

/** One more text of Steering. The first reason in the way wins. */
export function informed(
  comment: Comment,
  around: Around,
  { version, text }: NonNullable<Comment["block"]>,
): { readonly kind: Refusal | "recorded"; readonly comment: Comment } {
  const { atEnd, hasLastBlock, block } = comment;
  const isOver = around.change.endedAt !== null;
  const isNewOutcome = atEnd !== null && !atEnd.merge?.outcome && outcomeOf(around) !== null;
  const reasons: Readonly<Record<Refusal, boolean>> = {
    "unit-ended": isOver && (hasLastBlock || !isNewOutcome),
    "not-newer": block !== null && version <= block.version,
    "too-long": bytesOf(text) > longestBlock,
    "reserved-marker": text.includes(markerStart),
  };
  const kinds = Object.keys(reasons) as Refusal[];
  const refusal = kinds.find((kind) => reasons[kind]);
  if (refusal) return { kind: refusal, comment };
  const next = { ...comment, block: { version, text }, hasLastBlock: isOver, rest: null };
  return { kind: "recorded", comment: next };
}

/** The team asked for it: what stopped goes on, and one that somebody deleted may be created again. */
export const toCheck = (comment: Comment): Comment => ({
  ...comment,
  blocked: null,
  isToCheck: true,
  steps: 0,
  rest: null,
});

/** When the next look is. null: now. After the clock went back, nobody waits for longer than between the two. */
export function nextLook({ steps, steppedAt }: Comment, now: string): string | null {
  if (steps === 0) return null;
  const wait = delay(effectCheck, steps - 1)!;
  const at = secondsAfter(steppedAt!, wait);
  return at <= now || at > secondsAfter(now, wait) ? null : at;
}
/** When the next writing may leave, if it is not the first one. The same. `cadence`: in seconds. null: nobody configured it. */
export function nextWrite(comment: Comment, cadence: number | null, now: string): string | null {
  const { confirmed, sending, isToCheck } = comment;
  if (confirmed === null || sending !== null || isToCheck) return null;
  if (cadence === null) return secondsAfter(now, 60);
  const at = secondsAfter(confirmed.at, cadence);
  return at <= now || confirmed.at > now ? null : at;
}

const blockedBy = (comment: Comment, code: keyof typeof commentFacts, at: string): Comment => ({
  ...comment,
  blocked: { at, code },
  steps: 0,
  steppedAt: at,
  isToCheck: false,
});
/** One more look ended, and something is still missing. After the last one, it stops, but only if something may be there: without that, the looks go on, as far apart as the last ones. */
export function stepped(comment: Comment, now: string): Comment {
  const { steps, sending } = comment;
  const isLast = delay(effectCheck, steps) === null;
  if (isLast && sending !== null) return blockedBy(comment, "comment-no-answer", now);
  return { ...comment, steps: isLast ? steps : steps + 1, steppedAt: now };
}

/** The look showed nothing. The ones without what was sent have to come one after the other. */
export const unread = ({ sending, ...comment }: Comment, now: string): Comment =>
  stepped({ ...comment, sending: sending && { ...sending, absences: 0 } }, now);

/** GitHub may have another end of line, or none at the end. */
const isSame = (one: string, other: string) =>
  one.replaceAll("\r\n", "\n").trimEnd() === other.replaceAll("\r\n", "\n").trimEnd();

/** It is there, as it was sent. */
export function confirmed(comment: Comment, { body, ...linked }: Written): Comment {
  const { at, body: sent } = comment.sending!;
  const over = { sending: null, steps: 0, steppedAt: null };
  const { writes } = comment;
  return { ...comment, ...over, linked, confirmed: { at, sent, body }, writes: writes + 1 };
}

const enoughAbsences = 3;
/**
 * After a look that does not show what was sent. Without three in a row, it may still arrive. `isAsked`: by the team, and it does not count, because
 * many may come in the same second, before GitHub shows what it has.
 */
function missed(comment: Comment, isAsked: boolean, now: string): Meaning {
  const { sending } = comment;
  if (sending === null) return { comment, mayWrite: true };
  const absences = sending.absences + Number(!isAsked);
  return absences === enoughAbsences
    ? { comment: { ...comment, sending: null }, mayWrite: true }
    : { comment: stepped({ ...comment, sending: { ...sending, absences } }, now), mayWrite: false };
}

/** What a look showed. `linked`: null when it is no longer there. `others`: when it is not, all the ones of the Factory. */
export type Seen = { readonly linked: Written | null; readonly others: readonly Written[] };

type Meaning = { readonly comment: Comment; readonly mayWrite: boolean };
const withoutBody = ({ node, number }: Written) => ({ node, number });

/** The one that the Factory knows is there. */
function seenAgain(current: Comment, written: Written, isAsked: boolean, now: string): Meaning {
  const { sending, confirmed: known } = current;
  if (sending !== null && isSame(written.body, sending.body))
    return { comment: confirmed(current, written), mayWrite: false };
  const { comment, mayWrite } = missed(current, isAsked, now);
  const isEdited = known !== null && !isSame(written.body, known.body);
  return { comment: isEdited ? { ...comment, editedAt: now } : comment, mayWrite };
}

/** The one that the Factory knew is no longer there. `other`: another one of its own. */
function seenGone(gone: Comment, other: Written | undefined, isAsked: boolean, now: string) {
  if (other) return { comment: { ...gone, linked: withoutBody(other) }, mayWrite: true };
  return isAsked
    ? { comment: gone, mayWrite: true }
    : { comment: blockedBy(gone, "comment-removed", now), mayWrite: false };
}

/** What the look means. `mayWrite`: what is there is known, and another writing may leave. */
export function seen(before: Comment, { linked, others }: Seen, now: string): Meaning {
  // This is the look that the team asked for: it does not bring back what somebody deletes after it.
  const { isToCheck: isAsked } = before;
  const current = { ...before, isToCheck: false };
  if (linked !== null) return seenAgain(current, linked, isAsked, now);
  const gone = { ...current, linked: null, confirmed: null, sending: null, editedAt: null };
  if (others.length > 1)
    return { comment: blockedBy(gone, "comment-duplicated", now), mayWrite: false };
  const [found] = others;
  if (current.linked !== null) return seenGone(gone, found, isAsked, now);
  if (found === undefined) return missed(current, isAsked, now);
  const { sending } = current;
  // Only its own sending could have created it, whatever somebody wrote there since.
  return sending === null
    ? { comment: { ...current, linked: withoutBody(found) }, mayWrite: true }
    : { comment: confirmed(current, { ...found, body: sending.body }), mayWrite: false };
}

/** Right before it leaves. From here on, it may be there. */
export const attempted = (comment: Comment, id: string, body: string, at: string): Comment => ({
  ...comment,
  id,
  sending: { at, body, absences: 0 },
});
/** The look found nothing to write. */
export const looked = (comment: Comment): Comment => ({ ...comment, steps: 0 });
/** Nothing left after all. */
export const unsent = (comment: Comment): Comment => ({ ...comment, sending: null });
/** GitHub does not take it, and would not take the next one either. */
export const refused = (comment: Comment, now: string): Comment =>
  blockedBy(unsent(comment), "comment-refused", now);

/** What anyone may say of it now. */
export function shownOf(
  unit: string,
  comment: Comment,
  around: Around,
): { readonly state: "none" | "current" | "waiting" | "blocked"; readonly cause: Fact | null } {
  const { blocked } = comment;
  if (blocked) {
    const { code } = blocked;
    return { state: "blocked", cause: { code, text: commentFacts[code] } };
  }
  if (isDue(unit, comment, around)) return { state: "waiting", cause: null };
  return { state: comment.confirmed ? "current" : "none", cause: null };
}

export const effectOf = (unit: string) => `${unit}/comment`;
/** While it is not known what became of a writing, or the Factory no longer writes, also until the look that the team asked for. `nextAt`: null when only somebody goes on. */
export function pendingComment(unit: string, comment: Comment, now: string) {
  const { sending, blocked, steppedAt, isToCheck } = comment;
  // Who asked would take it for written.
  const since = sending?.at ?? blocked?.at ?? (isToCheck ? steppedAt : null);
  if (since === null) return [];
  const pending = {
    effect: effectOf(unit),
    type: "comment",
    since,
    nextAt: blocked ? null : (nextLook(comment, now) ?? now),
    lastCheckedAt: steppedAt,
  } as const;
  return [pending];
}
