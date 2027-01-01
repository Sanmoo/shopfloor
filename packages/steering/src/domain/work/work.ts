import type { Answer, Discard } from "../commands/given.ts";
import { type StatusCode, statusText } from "../texts/status.ts";
import type { Fact } from "../ticket/observation.ts";
import {
  type Debt,
  type Debts,
  noDebts,
  type Owed,
  type Receiver,
  receivers,
  withDebt,
  withoutCurrentRun,
  withoutRegistration,
} from "./debts.ts";
import type { KnownRun, Over, RunRequest, Seen, Spent } from "./run.ts";

/** What the current run may still do. */
export type Level = "free" | "suspended" | "interrupted" | "ended";

/** Why the Work does not go on for now. To lift one does not lift another. */
export type Restriction = {
  readonly code: "interrupted" | "authorization-inconclusive" | "checking-integration";
  readonly since: string;
};

/** How much a run, or the whole Work, may spend. Absolute. */
export type Balance = { readonly minutes: number; readonly costMicroUsd: number };

/** The run that was asked for, and is not final yet. */
export type CurrentRun = {
  readonly run: string;
  readonly level: Level;
  /** How many times the level changed. Every run begins at 0, and `free`. */
  readonly version: number;
  /** The last version that Execution confirmed. Until it is `version`, the level is owed. */
  readonly confirmed: number;
  /** It begins at 1, which goes with the request of the run. Until `confirmed` is `version`, it is owed. */
  readonly reserve: Balance & { readonly version: number; readonly confirmed: number };
  /** Until Execution says something of it, it spent nothing. */
  readonly seen: Seen;
};

/** The slot that it asks for. One at a time, and for one need. */
export type SlotRequest = {
  /** It is also the identity of the allocation. */
  readonly id: string;
  /** Why it did not get one the last time. null: nobody knows what became of the request. */
  readonly refusal: string | null;
};
/** A run that has its slot, on the way to Execution. */
export type Start = {
  readonly run: string;
  readonly allocation: string;
  /** null: nobody asked for the run yet. From then on it is the current one, and the request goes out again as it is, until Execution answers. */
  readonly request: RunRequest | null;
  /** Execution did not take it. It is over only when no request that is late can begin it any more. */
  readonly isRefused: boolean;
};
/** What failed on the way to a run. `failures`: in a row. */
export type FailedStep = {
  readonly step: "slot" | "register-unit" | "read-change" | "start-run" | "integration";
  readonly failures: number;
  readonly since: string;
  /** null: only a person makes it go on. */
  readonly retryAt: string | null;
  /** What the other module answered, and why. `code` null: nothing. */
  readonly code: string | null;
  readonly reason: string | null;
};

export type PullRequest = { readonly number: number; readonly url: string };
/** `branch`: where its own pull request went, or null when it is where the binding says. */
export type Merge = { readonly pullRequest: number; readonly branch: string | null };

/** By the unit. What the entry fixed stays in the ticket, which keeps the unit open until the Work ends. */
export type Work = {
  /** The identity of the ticket. */
  readonly ticket: string;
  /** 1, of `w1`. */
  readonly cycle: number;
  /** Its place among all the Works: smaller in the ones that were admitted before. */
  readonly sequence: number;
  /** The branch that its pull request has to get to. */
  readonly base: string;
  /** The digest of the file with its request, which stays after the end too. */
  readonly request: string;
  /** The ones of the binding, until somebody fixes others. */
  readonly limits: Balance;
  /** `ending`: the outcome is decided, and something still has to be proved before the end. */
  readonly status: "active" | "ending" | "ended";
  readonly endedAt: string | null;
  /** While it is active. The oldest first. */
  readonly restrictions: readonly Restriction[];
  /** What cancels it, if a reading of the pull requests proves that none of them was the cause. null: nothing to prove. */
  readonly closing: Fact | null;
  readonly currentRun: CurrentRun | null;
  /** Every one that was asked for, in order. */
  readonly runs: readonly KnownRun[];
  /** Its own, as Engineering said the last time that somebody asked. null: there was none. */
  readonly pullRequest: PullRequest | null;
  /** Somebody closed it without a merge, as Engineering last read it. */
  readonly isPullRequestClosed: boolean;
  /** What is known of the merge of its own pull request. `undetermined`: nobody knows where it went. */
  readonly integration: "undetermined" | Merge | null;
  /** The request had its implementation: a run concluded, or published. It stays so. */
  readonly isAttended: boolean;
  /** Of the unit, in Engineering, which then has to know when it ends. `asked`: without an answer that says so, it may have it. */
  readonly registration: "none" | "asked" | "done";
  /** The name that Engineering gave it. null: it did not. */
  readonly branch: string | null;
  /** What others still have to hear, besides what `currentRun` says that is owed. */
  readonly debts: Debts;
  /** null: it is active. Until the end, and after it too, a canceled one may still be a delivered one. */
  readonly outcome: { readonly kind: "delivered" | "canceled"; readonly cause: Fact } | null;
  /** What it asks for a slot for, as the last evaluation found. null too as soon as it does not hold any more. */
  readonly seeks: "run" | "environment" | null;
  /** null: it did not ask for one, or it got it. */
  readonly slot: SlotRequest | null;
  readonly start: Start | null;
  /** The last step that failed, until it works. */
  readonly failed: FailedStep | null;
  /** Since when the file with its request is not there, or is another: nothing begins without it. */
  readonly requestLostSince: string | null;
  /** Since when nothing would happen to it any more without a person, who does not know. */
  readonly silentSince: string | null;
  /** Since when it cannot be evaluated, because another module has a damaged record of it. */
  readonly unreadSince: string | null;
  /** What somebody accepted to lose of it. */
  readonly discards: readonly Discard[];
  /** What was answered to each command that it decided. shortcut: none ever leaves; nobody gives thousands of them to one Work. */
  readonly commands: readonly { readonly id: string; readonly answer: Answer }[];
  /** What the comment of its pull request says of it, or is about to. null: Engineering does not have the unit yet. */
  readonly block: string | null;
  /** What the team reads of it. `since`: when it became so. */
  readonly shown: Fact & { readonly code: StatusCode; readonly since: string };
};

/** What the ticket says of the Work now. */
export type Standing = {
  /** Why it no longer authorizes the Work. */
  readonly withdrawal: Fact | null;
  /** The pull request of another cycle was merged. */
  readonly deliveredElsewhere: Fact | null;
  /** false: the last reading did not conclude. */
  readonly isKnown: boolean;
};

/** The entry opened a unit in the ticket. */
export const born = (
  ticket: string,
  bound: Pick<Work, "cycle" | "sequence" | "base" | "request" | "limits">,
  now: string,
): Work => ({
  ticket,
  ...bound,
  status: "active",
  endedAt: null,
  restrictions: [],
  closing: null,
  currentRun: null,
  runs: [],
  pullRequest: null,
  isPullRequestClosed: false,
  integration: null,
  isAttended: false,
  registration: "none",
  branch: null,
  debts: noDebts,
  outcome: null,
  seeks: null,
  slot: null,
  start: null,
  failed: null,
  requestLostSince: null,
  silentSince: null,
  unreadSince: null,
  discards: [],
  commands: [],
  block: null,
  shown: { code: "queued", text: statusText("queued", null), since: now },
});

export const isRestricted = ({ restrictions }: Work, code: Restriction["code"]): boolean =>
  restrictions.some((restriction) => restriction.code === code);

/** Only the last version counts: the ones before it, if they were not confirmed, never go out any more. */
export type Order = {
  readonly to: "execution";
  readonly run: string;
  readonly version: number;
} & ({ readonly kind: "level"; readonly level: Level } | ({ readonly kind: "reserve" } & Balance));
export type Due = Debt | Order;

function ordersOf({ currentRun }: Work): readonly Order[] {
  if (currentRun === null) return [];
  const { run, level, version, confirmed, reserve } = currentRun;
  const { minutes, costMicroUsd } = reserve;
  const order = { to: "execution", run } as const;
  return [
    { ...order, kind: "level" as const, version, level, isOwed: confirmed < version },
    {
      ...order,
      kind: "reserve" as const,
      version: reserve.version,
      minutes,
      costMicroUsd,
      isOwed: reserve.confirmed < reserve.version,
    },
  ].filter(({ isOwed }) => isOwed);
}

/** What goes out next to a receiver. The level first of all: whatever else fails, an agent that has to stop does. */
export const dueTo = <To extends Receiver>(
  work: Work,
  receiver: To,
): Extract<Due, { readonly to: To }> | undefined =>
  [...ordersOf(work), ...work.debts.queue].find(
    (due): due is Extract<Due, { readonly to: To }> => due.to === receiver,
  );

/** Two dues of a Work never have the same one. */
export const keyOf = (due: Due): string =>
  "number" in due ? String(due.number) : `${due.kind} ${due.version} ${due.run}`;

export const owedReceivers = (work: Work): readonly Receiver[] =>
  receivers.filter((receiver) => dueTo(work, receiver) !== undefined);

export const owing = (work: Work, owed: Owed): Work => ({
  ...work,
  debts: withDebt(work.debts, owed),
});

/** Who it was owed to has it. What took its place in the meantime is still owed. */
export function paid(work: Work, due: Due): Work {
  if ("number" in due) {
    const queue = work.debts.queue.filter(({ number }) => number !== due.number);
    // Somebody confirmed it before.
    if (queue.length === work.debts.queue.length) return work;
    const rest = { ...work, debts: { ...work.debts, queue } };
    return due.kind === "unit-ended" && due.to === "engineering"
      ? owing(rest, { ...due, to: "execution" })
      : rest;
  }
  const { currentRun } = work;
  if (currentRun?.run !== due.run) return work;
  const { reserve } = currentRun;
  const confirmed =
    due.kind === "level"
      ? { ...currentRun, confirmed: due.version }
      : { ...currentRun, reserve: { ...reserve, confirmed: due.version } };
  return { ...work, currentRun: confirmed };
}

/** Wherever it went, there is nothing else to do for it. */
export const isMerged = ({ integration }: Work): boolean =>
  integration !== null && integration !== "undetermined";

function levelOf(work: Work): Level {
  if (work.status !== "active" || isMerged(work) || work.start?.isRefused) return "ended";
  if (isRestricted(work, "interrupted")) return "interrupted";
  return work.restrictions.length > 0 ? "suspended" : "free";
}

/** Whatever changes what the level comes from ends here: nobody sees one without the other. */
export function levelled(work: Work): Work {
  const { currentRun: run } = work;
  const level = levelOf(work);
  // Execution never goes back from the end.
  if (run === null || run.level === level || run.level === "ended") return work;
  return { ...work, currentRun: { ...run, level, version: run.version + 1 } };
}

/** `since`: null when the restriction does not hold any more. */
export function restricted(work: Work, code: Restriction["code"], since: string | null): Work {
  if (isRestricted(work, code) === (since !== null)) return work;
  const others = work.restrictions.filter((restriction) => restriction.code !== code);
  return { ...work, restrictions: since === null ? others : [...others, { code, since }] };
}

/** That step works, or does not matter any more. */
const without = ({ failed }: Work, step: FailedStep["step"]): FailedStep | null =>
  failed?.step === step ? null : failed;

/** From here on nothing else begins. It only ends when nothing acts for it any more. */
export const decided = (work: Work, outcome: NonNullable<Work["outcome"]>): Work =>
  levelled({
    ...work,
    status: "ending",
    restrictions: [],
    closing: null,
    failed: without(work, "integration"),
    silentSince: null,
    outcome,
  });

/** Without a delivery. The first cause stays. */
export const canceled = (work: Work, cause: Fact): Work =>
  work.status === "active" ? decided(work, { kind: "canceled", cause }) : work;

/** Somebody told it to stop. */
export const interrupted = (work: Work, now: string): Work =>
  work.status === "active" ? levelled(restricted(work, "interrupted", now)) : work;

/** Somebody told it to go on. Whatever else holds it still does. */
export const resumed = (work: Work): Work => levelled(restricted(work, "interrupted", null));

/** A merge closes the ticket: before anybody calls it canceled, the pull requests have to be read. */
const closingOf = ({ withdrawal, deliveredElsewhere }: Standing): Fact | null =>
  deliveredElsewhere ?? (withdrawal?.code === "ticket-closed" ? withdrawal : null);

/** What follows from what the ticket says. `work` itself when nothing changes. */
export function controlled(work: Work, standing: Standing, now: string): Work {
  if (work.status !== "active") return work;
  const { withdrawal, isKnown } = standing;
  const closing = closingOf(standing);
  if (withdrawal !== null && closing === null) return canceled(work, withdrawal);
  const isChecking = closing !== null || work.integration === "undetermined";
  const next = closing?.code === work.closing?.code ? work : { ...work, closing };
  const read = restricted(next, "authorization-inconclusive", isKnown ? null : now);
  return levelled(restricted(read, "checking-integration", isChecking ? now : null));
}

/** One that it had does not go away. */
export const withPullRequest = (work: Work, found: PullRequest | null): Work =>
  found === null ? work : { ...work, pullRequest: { number: found.number, url: found.url } };

/** Before Engineering is asked. */
export const registering = (work: Work): Work => ({ ...work, registration: "asked" });

/** Engineering answered that it has the unit. Nobody has to ask it again. */
export const registered = (work: Work, branch: string | null): Work => ({
  ...work,
  registration: "done",
  branch,
  failed: without(work, "register-unit"),
  debts: withoutRegistration(work.debts),
});

/** Before the unit is there, Engineering has no comment to write it in. */
export const showing = (work: Work, block: string): Work =>
  work.registration !== "done" || work.block === block
    ? work
    : owing({ ...work, block }, { to: "engineering", kind: "block" });

/** What was asked for, or given, for a run that nobody asked for yet goes back, also if nobody knows whether it was given. */
function givenBack(work: Work): Work {
  const { slot, start } = work;
  const allocation = slot?.id ?? (start?.request === null ? start.allocation : undefined);
  if (allocation === undefined) return work;
  const without = { ...work, slot: null, start: null };
  return owing(without, { to: "resources", kind: "end-allocation", allocation });
}

/** Whatever changes what it asks for a slot for ends here: a slot never serves another need. */
export const seeking = (work: Work, seeks: Work["seeks"]): Work =>
  seeks === work.seeks ? work : givenBack({ ...work, seeks });

const nothingSpent: Spent = { seconds: 0, costMicroUsd: 0, unknownMessages: 0 };

/** From here on, `run` may have begun, also without an answer. */
export function runAsked(
  work: Work,
  { run, allocation, ...balance }: { readonly run: string; readonly allocation: string } & Balance,
): Work {
  if (work.status !== "active" || work.currentRun !== null)
    throw new Error(`the run ${run} cannot be the current one`);
  const reserve = { ...balance, version: 1, confirmed: 1 };
  const known = { run, heard: 0, allocation, need: null, stops: [], over: null, ending: null };
  const seen = { spent: nothingSpent, doing: "goes-on", until: null } as const;
  return levelled({
    ...work,
    currentRun: { run, level: "free", version: 0, confirmed: 0, reserve, seen },
    runs: [...work.runs, known],
    seeks: null,
  });
}

/** What the current run may spend from now on, in all. */
export function reserved(work: Work, balance: Balance): Work {
  const { currentRun } = work;
  if (currentRun === null) return work;
  const reserve = { ...currentRun.reserve, ...balance, version: currentRun.reserve.version + 1 };
  return { ...work, currentRun: { ...currentRun, reserve } };
}

export function knownRun({ runs }: Work, run: string): KnownRun {
  const known = runs.find((each) => each.run === run);
  if (known === undefined) throw new Error(`the run ${run} was never asked for`);
  return known;
}
export const withRun = (work: Work, known: KnownRun): Work => ({
  ...work,
  runs: work.runs.map((each) => (each.run === known.run ? known : each)),
});

/** Execution has the run that was on its way: it said so, or it is already over. What failed before does not matter any more, unless it was refused. */
export const begun = ({ start, failed }: Work): Pick<Work, "start" | "failed"> => ({
  start: null,
  failed: start === null || start.isRefused ? failed : null,
});

/**
 * Nothing of `run` acts any more, and it has no stops. `work` itself if that was known: the end of an older run, told again, does not reach the current
 * one. Only its last event says what became of its allocation.
 */
export function runOver(work: Work, run: string, over: Over): Work {
  const known = knownRun(work, run);
  if (known.over !== null) return work;
  const next = withRun(work, { ...known, over, stops: [], need: null });
  const rest = {
    ...next,
    currentRun: null,
    ...begun(work),
    isAttended: work.isAttended || over.outcome === "concluded",
    debts: withoutCurrentRun(work.debts),
  };
  return seeking(rest, null);
}

/** By the runs that are over. Each one counts once, however many times its end comes. */
export const spentOf = ({ runs }: Work): Spent =>
  runs.reduce<Spent>(
    (all, { over }) =>
      over === null
        ? all
        : {
            seconds: all.seconds + over.spent.seconds,
            costMicroUsd: all.costMicroUsd + over.spent.costMicroUsd,
            unknownMessages: all.unknownMessages + over.spent.unknownMessages,
          },
    nothingSpent,
  );
