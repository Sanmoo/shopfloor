import type { Limit } from "../commands/command.ts";
import type { Answer, Errand, NoticeAct, Reply, Task } from "../commands/given.ts";
import {
  isReplaced,
  limitDone,
  noBalance,
  noBalanceInAll,
  notOfLimit,
  notTaken,
  resumeLine,
  runIsOver,
  wasCarriedOut,
  wasOnlyLimited,
} from "../texts/notice-reply.ts";
import { wasDiscarded } from "../texts/discard.ts";
import { wasLimited } from "../texts/reply.ts";
import { type Mentioned, shownIn } from "../ticket/notices.ts";
import type { Ticket } from "../ticket/ticket.ts";
import { lackingInAll, limited, limitIn, totalSpent, usedUp, withLimits } from "./due.ts";
import type { Spent, Stop, StopCause } from "./run.ts";
import { goingOn } from "./status.ts";
import { knownRun, type Work } from "./work.ts";

/** `settle`: what follows by itself from what was done to the Work. `newId`: another identity, for what others are asked for. */
export type Around = {
  /** Where the command was given, as it is now. */
  readonly ticket: Ticket;
  readonly now: string;
  readonly settle: (work: Work) => Work;
  readonly newId: () => string;
};
export type Obeyed = { readonly next: Work; readonly answer: Answer };

const stopsOf = (work: Work): readonly Stop[] =>
  work.currentRun ? knownRun(work, work.currentRun.run).stops.map(({ stop }) => stop) : [];

/** What Execution is asked for about a cause. To accept a loss is another command, and a limit comes with its value. */
const acts = ["grantAttempt", "restartQueue", "checkAgain", "proceed"] as const;
const isAct = (act: string): act is (typeof acts)[number] =>
  (acts as readonly string[]).includes(act);

/** Only who publishes knows more of one that nobody knows, and some are defects of the Definition. */
const isTakenAway = ({ code, acts: possible }: StopCause): boolean =>
  code === "native-unresolved" || possible.some(isAct);

/** One for each thing that the causes of now need: the notice shows only one of them. */
function tasksFor({ causes }: Stop, newId: () => string): readonly Task[] {
  const risk = causes.find(({ code }) => code === "not-preserved")?.details;
  const kinds = causes.flatMap(({ code, acts: possible }) =>
    code === "native-unresolved" ? "look-again" : possible.filter(isAct),
  );
  return [...new Set(kinds)].map((kind): Task => {
    const id = newId();
    return kind === "checkAgain" && risk?.kind === "risk"
      ? { id, kind: "save-in-run", episode: risk.risk.episode }
      : { id, kind };
  });
}

type Known = { readonly spent: Spent; readonly limits: NonNullable<StopCause["limits"]> };
/** What an activity spent, of what it may. The last cause knows better. undefined: it did not stop because of a limit. */
const spentIn = ({ causes }: Stop): Known | undefined =>
  causes.findLast(({ code }) => code === "time-exhausted" || code === "cost-exhausted") as
    | (StopCause & Known)
    | undefined;

type Names = readonly Limit["limit"][];
/**
 * What the limits do not leave, as who gave the command has to hear it. `own`: of an activity, with what it spent. `given`: the ones that came with the
 * command. null: there is enough.
 */
function refusalFor(
  work: Work,
  { own, inAll, given }: Record<"own" | "inAll" | "given", Names>,
  { number, activity, ticket }: { number: number; activity: Known | undefined; ticket: Ticket },
): Reply | null {
  const { reference } = ticket.page;
  const all = { spent: totalSpent(work), limits: work.limits };
  if (activity && own.length > 0)
    return noBalance(number, { lacking: own, given }, activity, reference);
  const [first] = inAll;
  if (first === undefined) return null;
  return activity
    ? noBalanceInAll(first, all, reference)
    : noBalance(number, { lacking: inAll, given }, all, reference);
}

type Asked = Mentioned & { readonly resumes: boolean };
/** About the limit of the whole Work, which is fixed here. Only a run that stopped because of it has to hear the rest. */
function ofTheWork(work: Work, limits: readonly Limit[], asked: Asked, around: Around): Obeyed {
  const { number, resumes } = asked;
  const { reference } = around.ticket.page;
  const fixed = limited(work, withLimits(work.limits, limits));
  const lacking = lackingInAll(fixed);
  if (!resumes) {
    const [{ limit, value }] = limits as readonly [Limit];
    const change = [limitIn(work.limits, limit)!, value] as const;
    const lines = [resumeLine(number, lacking, reference)];
    return { next: around.settle(fixed), answer: wasLimited(work.cycle, limit, change, lines) };
  }
  const refusal = refusalFor(
    work,
    { own: [], inAll: lacking, given: limits.map(({ limit }) => limit) },
    { number, activity: undefined, ticket: around.ticket },
  );
  if (refusal) return { next: around.settle(work), answer: refusal };
  const next = around.settle(fixed);
  const stop = stopsOf(work).find(({ causes }) =>
    causes.some(({ code }) => code === "reserve-exhausted"),
  );
  const errand = {
    ...errandOf(work, asked, stop),
    hadEffect: stop === undefined || limits.length > 0,
    done: limits.map(({ limit, value }) =>
      limitDone("limite total", limit, [limitIn(work.limits, limit)!, value]),
    ),
  };
  const answer = stop
    ? { ...errand, tasks: tasksFor(stop, around.newId) }
    : carriedOut(next, errand, around);
  return { next, answer };
}

/** With nothing to do yet. */
const errandOf = (work: Work, { number, since, resumes }: Asked, stop?: Stop): Errand => ({
  kind: "errand",
  notice: number,
  since,
  resumes,
  on: stop
    ? {
        run: work.currentRun!.run,
        stop: stop.stop,
        causes: stop.causes.filter(isTakenAway).map(({ code }) => code),
      }
    : null,
  tasks: [],
  before: null,
  hadEffect: false,
  done: [],
  loss: null,
});

/** A limit that the notice does not speak of, or not any more. null: it speaks of all of them. */
function unfit(
  { number, about, acts: lines, resumes }: Asked,
  limits: readonly Limit[],
  stop: Stop | undefined,
): Reply | null {
  const [first] = limits;
  if (first === undefined) return null;
  const known = stop && spentIn(stop);
  if (!known && about.facts.code !== "activity-limit")
    return resumes ? notOfLimit(number, first.limit, lines) : notTaken(number, lines);
  if (stop && !known) return isReplaced(number);
  const without = known && limits.find(({ limit }) => limitIn(known.limits, limit) === null);
  return without ? notOfLimit(number, without.limit, lines) : null;
}

/** Of what no stop says, or not any more. */
function withoutStop(work: Work, asked: Asked, around: Around): Answer {
  const { facts } = asked.about;
  const errand = errandOf(work, asked);
  const id = around.newId();
  if (facts.code === "records-unreadable" && facts.of === "request")
    return { ...errand, tasks: [{ id, kind: "read-request" }] };
  // Also with a run going on: only Engineering knows whether the work was saved, or lost.
  if (facts.code === "progress-at-risk" && facts.episode !== null)
    return { ...errand, tasks: [{ id, kind: "save-after-run", episode: facts.episode }] };
  // The ticket is still to hear it.
  return work.currentRun === null ? runIsOver(asked.number) : carriedOut(work, errand, around);
}

/** Everything that the command brings is checked here, before anything is asked of anybody. */
function answerTo(work: Work, limits: readonly Limit[], asked: Asked, around: Around): Answer {
  const { number, resumes, about } = asked;
  const stop = stopsOf(work).find((each) => each.stop === about.stop);
  const refusal = unfit(asked, limits, stop);
  if (refusal) return refusal;
  if (stop === undefined) return withoutStop(work, asked, around);
  const known = spentIn(stop);
  const setting = limits.map(({ limit, value }): Task => ({
    id: around.newId(),
    kind: "setLimit",
    limit,
    value,
    before: limitIn(known!.limits, limit)!,
  }));
  const errand = { ...errandOf(work, asked, stop), tasks: setting };
  if (!resumes) return errand;
  const lacking = known && {
    own: usedUp(known.spent, withLimits(known.limits, limits)),
    inAll: lackingInAll(work),
    given: limits.map(({ limit }) => limit),
  };
  const where = { number, activity: known, ticket: around.ticket };
  return (
    (lacking && refusalFor(work, lacking, where)) ?? {
      ...errand,
      tasks: [...setting, ...tasksFor(stop, around.newId)],
    }
  );
}

/** To give up what could not be saved and then, if a run waits for that, to let it go on. */
function discardFor(work: Work, code: string | null, asked: Asked, { newId }: Around): Answer {
  const { number, about, acts: lines } = asked;
  const { facts } = about;
  if (facts.code !== "progress-at-risk" || facts.episode === null) return notTaken(number, lines);
  const stop = stopsOf(work).find((each) => each.stop === about.stop);
  const errand = errandOf(work, asked, stop);
  const discard = { id: newId(), kind: "discard", episode: facts.episode, code } as const;
  if (stop === undefined) return { ...errand, tasks: [discard] };
  return {
    ...errand,
    // Another cause of the same stop is not about this.
    on: { ...errand.on!, causes: ["not-preserved"] },
    tasks: [discard, { id: newId(), kind: "continueFromSafePoint" }],
  };
}

/** What comes of an act about a notice that is open. */
export function askedOf(work: Work, act: NoticeAct, mentioned: Mentioned, around: Around): Obeyed {
  if (act.type === "discard-notice") {
    const asked = { ...mentioned, resumes: true };
    return { next: around.settle(work), answer: discardFor(work, act.code, asked, around) };
  }
  const resumes = act.type === "resume-notice";
  const limits = act.type === "resume-notice" ? act.limits : [act.limit];
  const asked = { ...mentioned, resumes };
  return mentioned.about.key === "limit"
    ? ofTheWork(work, limits, asked, around)
    : { next: around.settle(work), answer: answerTo(work, limits, asked, around) };
}

/** The same, when Execution is who says it. `lacking`: with its names. */
export function notProceeding(
  work: Work,
  { notice: number, on }: Errand,
  lacking: readonly string[],
  ticket: Ticket,
): Reply {
  // Somebody else may have resolved it since Execution answered.
  const found = stopsOf(work).find((each) => each.stop === on!.stop);
  const of = (name: string) =>
    (["minutes", "cost"] as const).filter((limit) =>
      lacking.includes(`${name}-${limit === "minutes" ? "time" : "cost"}`),
    );
  const all = { own: of("occurrence"), inAll: of("reserve"), given: [] };
  return (
    refusalFor(work, all, { number, activity: found && spentIn(found), ticket }) ??
    isReplaced(number)
  );
}

/** What came of it, with nothing left to do. `isOpen`: the ticket goes on saying what the notice says. */
export function carriedOut(
  work: Work,
  errand: Errand,
  { ticket, now }: Pick<Around, "ticket" | "now">,
  isOpen = false,
) {
  const { notice, resumes, on } = errand;
  const { reference } = ticket.page;
  if (!resumes) {
    const stop = stopsOf(work).find((each) => each.stop === on?.stop);
    const known = stop && spentIn(stop);
    const lines = known ? [resumeLine(notice, usedUp(known.spent, known.limits), reference)] : [];
    return wasOnlyLimited(errand, lines);
  }
  const others = shownIn(ticket).filter(({ number }) => isOpen || number !== notice);
  const rest = goingOn(work, others, { ticket: reference, now });
  return errand.loss
    ? wasDiscarded(notice, errand.loss, goesOnAfter(work, errand), rest)
    : wasCarriedOut(errand, isOpen, rest);
}

/** Whether the run that stopped because of what was not saved goes on without it. */
export const goesOnAfter = (work: Work, { on }: Errand): boolean =>
  on !== null && knownRun(work, on.run).over === null;

/** Whether one of these causes is still in the stop, as far as Execution told. */
export const holds = (work: Work, on: Errand["on"], codes: readonly string[]): boolean =>
  stopsOf(work).some(
    ({ stop, causes }) => stop === on?.stop && causes.some(({ code }) => codes.includes(code)),
  );

/** Why the work of the run was not saved, as Execution told. undefined: it does not say so any more. */
export const riskOf = (work: Work, { on }: Errand): string | undefined =>
  stopsOf(work)
    .filter(({ stop }) => stop === on?.stop)
    .flatMap(({ causes }) => causes)
    .find(({ code }) => code === "not-preserved")?.fact.text;
