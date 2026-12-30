import type { EndCause, Fact, Position } from "../api/types.ts";
import type { Invocation, KeptSession, RequiredEnd } from "./invocation.ts";
import { mustCease, type Restriction } from "./recording.ts";
import type { Occurrence, Run } from "./run.ts";
import { stopForAttempts, stopForLimit, type LimitCode, type Moment } from "./stops.ts";

/** A turn cut by a fall may have gone on for this long after its last mark. */
const secondsUnmarked = 60;
const secondsToAbandon = 600;

export const vanished: Fact = { code: "sandbox-vanished", text: "O ambiente sumiu." };

/** What each cause does to the attempt. null: it goes on, and another invocation serves it. */
const effects: Readonly<
  Record<EndCause, { readonly fails: Fact } | { readonly stops: LimitCode } | null>
> = {
  level: null,
  installation: null,
  "controller-gone": null,
  "internal-failure": null,
  "sandbox-silent": null,
  "sandbox-lost": { fails: vanished },
  "agent-ended": {
    fails: { code: "agent-ended", text: "O agente parou sem entregar o resultado." },
  },
  "not-started": {
    fails: { code: "agent-not-started", text: "O agente não chegou a começar." },
  },
  "occurrence-time": { stops: "time-exhausted" },
  "occurrence-cost": { stops: "cost-exhausted" },
  "reserve-time": { stops: "reserve-exhausted" },
  "reserve-cost": { stops: "reserve-exhausted" },
};

const secondsBetween = (from: string, to: string) =>
  Temporal.Instant.from(from).until(to).total("seconds");

export const invocationOf = ({ invocations }: Run, id: string): Invocation | undefined =>
  invocations.find((invocation) => invocation.id === id);

const openTurn = (run: Run, id: string) =>
  invocationOf(run, id)?.turns.find(({ to }) => to === null);

const changeInvocation = (
  run: Run,
  id: string,
  change: (invocation: Invocation) => Invocation,
): Run => ({
  ...run,
  invocations: run.invocations.map((each) => (each.id === id ? change(each) : each)),
});

export const changeOccurrence = (
  run: Run,
  position: Position,
  change: (occurrence: Occurrence) => Occurrence,
): Run => ({
  ...run,
  occurrences: run.occurrences.map((each) => (each.position === position ? change(each) : each)),
});

/** Asks the invocations that `isMeant` chooses to end. An end asked before stays as it was, with its instant and its cause. */
export const requireEnd = (
  run: Run,
  end: RequiredEnd,
  isMeant: (invocation: Invocation) => boolean,
): Run => ({
  ...run,
  invocations: run.invocations.map((each) =>
    each.end === null && isMeant(each) ? { ...each, end } : each,
  ),
});

/** The same, of all of them, if the requester or the Installation does not let what is under way go on. */
export const requireEndByOrder = (run: Run, restriction: Restriction, end: RequiredEnd): Run =>
  mustCease(run, restriction) ? requireEnd(run, end, () => true) : run;

/**
 * Asks one to end, if nobody did. When the clock went back, its instant is written again: what counts from it would take too long.
 */
export const requireEndOf = (run: Run, id: string, end: RequiredEnd): Run =>
  changeInvocation(run, id, (each) => {
    if (each.end === null) return { ...each, end };
    return each.end.at > end.at ? { ...each, end: { ...each.end, at: end.at } } : each;
  });

/** Adds to the occurrence the time of the open turn since its last mark, which goes to `at`. Without an open turn, nothing. */
export function spendTime(
  run: Run,
  id: string,
  { seconds, at, isOver }: { readonly seconds: number; readonly at: string; isOver: boolean },
): Run {
  const invocation = invocationOf(run, id);
  if (!invocation || !openTurn(run, id)) return run;
  const marked = changeInvocation(run, id, (each) => ({
    ...each,
    turns: each.turns.map((turn) =>
      turn.to === null ? { ...turn, markedAt: at, to: isOver ? at : null } : turn,
    ),
  }));
  return changeOccurrence(marked, invocation.position, ({ spent, ...rest }) => ({
    ...rest,
    spent: { ...spent, seconds: spent.seconds + Math.max(0, seconds) },
  }));
}

/** The same, by the calendar: no supervisor measured it. */
export function spendTimeUntil(run: Run, id: string, at: string, isOver: boolean): Run {
  const from = openTurn(run, id)?.markedAt ?? at;
  return spendTime(run, id, { seconds: secondsBetween(from, at), at, isOver });
}

/** The same, when nobody saw it end: it may have gone on for a while after its last mark. */
export function spendUnseenTime(run: Run, id: string): Run {
  const from = openTurn(run, id)?.markedAt;
  if (from === undefined) return run;
  const until = Temporal.Instant.from(from).add({ seconds: secondsUnmarked });
  return spendTimeUntil(run, id, until.toString({ fractionalSecondDigits: 3 }), true);
}

/** The machine proved that nothing of it runs. Its open turn ended before, with its time spent. */
export const proveGone = (run: Run, id: string, now: string): Run =>
  changeInvocation(run, id, (each) => ({ ...each, goneAt: each.goneAt ?? now }));

/** Adds what the messages cost. Only the ones that nobody counted yet. */
export const spendMessages = (
  run: Run,
  position: Position,
  messages: readonly { readonly costMicroUsd: number | null }[],
): Run =>
  changeOccurrence(run, position, ({ spent, ...rest }) => ({
    ...rest,
    spent: {
      ...spent,
      costMicroUsd: messages.reduce(
        (total, { costMicroUsd }) => total + (costMicroUsd ?? 0),
        spent.costMicroUsd,
      ),
      unknownMessages:
        spent.unknownMessages + messages.filter(({ costMicroUsd }) => costMicroUsd === null).length,
    },
  }));

export type LeftSession = KeptSession & { readonly delegation: string | null };
type Left = {
  readonly sessions: readonly LeftSession[];
  /** The ones that nobody counted yet. */
  readonly messages: readonly { readonly costMicroUsd: number | null }[];
  readonly calls: readonly { readonly tool: string }[];
};

function countsOf(calls: Left["calls"]): Invocation["calls"] {
  const counts = new Map<string, number>();
  for (const { tool } of calls) counts.set(tool, (counts.get(tool) ?? 0) + 1);
  return [...counts].map(([tool, count]) => ({ tool, count }));
}

/** Records the end of an invocation whose process is gone, and what its cause does. An invocation ends only once. */
export function endInvocation(run: Run, id: string, left: Left, moment: Moment): Run {
  const invocation = invocationOf(run, id);
  if (!invocation?.end || invocation.goneAt === null || invocation.endedAt !== null) return run;
  const { position, end } = invocation;
  const activity = left.sessions.findLast(({ delegation }) => delegation === null);
  const ended = changeInvocation(run, id, (each) => ({
    ...each,
    endedAt: moment.now,
    session: activity?.session ?? null,
    delegationSessions: left.sessions.flatMap(({ delegation, session, digest }) =>
      delegation === null ? [] : [{ delegation, session, digest }],
    ),
    calls: countsOf(left.calls),
  }));
  const kept = changeOccurrence(ended, position, (each) => ({
    ...each,
    session: activity ? { session: activity.session, digest: activity.digest } : each.session,
  }));
  return failLost(
    applyCause(spendMessages(kept, position, left.messages), position, end, moment),
    invocation.sandbox,
    moment,
  );
}

function applyCause(run: Run, position: Position, end: RequiredEnd, moment: Moment): Run {
  const effect = effects[end.cause];
  if (effect === null || (end.cause === "not-started" && !end.failsAttempt)) return run;
  if ("fails" in effect) return failAttempt(run, position, effect.fails, moment);
  return stopForLimit(run, at(run, position), effect.stops, moment);
}

export const at = ({ occurrences }: Run, position: Position) =>
  occurrences.find((each) => each.position === position) as Occurrence;

/** The open attempt ends without a result, and the next one begins alone, if there is one. */
export function failAttempt(run: Run, position: Position, fact: Fact, moment: Moment): Run {
  const occurrence = at(run, position);
  if (!occurrence.isAttemptOpen) return run;
  const failed = changeOccurrence(run, position, (each) => ({ ...each, isAttemptOpen: false }));
  return occurrence.attempt < occurrence.limits.attempts
    ? failed
    : stopForAttempts(failed, occurrence, fact, moment);
}

/** In a sandbox proved lost, the open attempts that used it fail. The one of an invocation that did not end waits for its end. */
function failLost(run: Run, resource: string, moment: Moment): Run {
  if (run.sandbox?.resource !== resource || !run.sandbox.isLost) return run;
  const isServed = (position: Position) =>
    run.invocations.some((each) => each.position === position && each.endedAt === null);
  return run.occurrences
    .filter(({ position, limits }) => limits.minutes !== null && !isServed(position))
    .reduce((failing, { position }) => failAttempt(failing, position, vanished, moment), run);
}

/** What Resources says of a sandbox of the run, about one that is not in use any more included. A proved loss is never taken back. */
export function noteSituation(
  run: Run,
  resource: string,
  situation: "alive" | "verifying" | "ceased",
  moment: Moment,
): Run {
  const { sandbox } = run;
  if (sandbox?.resource !== resource || sandbox.isLost) return run;
  const isLost = situation === "ceased";
  const noted = { ...sandbox, isLost, isSilent: situation === "verifying" };
  return failLost({ ...run, sandbox: noted }, resource, moment);
}

/** Nothing of it runs in the sandbox any more. */
export const proveCommands = (run: Run, id: string): Run =>
  changeInvocation(run, id, (each) => ({ ...each, commands: "stopped" }));

/** Only after 10 minutes without the proof. The sandbox has to be left. */
export const abandonCommands = (run: Run, id: string, now: string): Run =>
  changeInvocation(run, id, (each) =>
    each.end !== null && secondsBetween(each.end.at, now) >= secondsToAbandon
      ? { ...each, commands: "abandoned" }
      : each,
  );

/** Whether an agent may work in the sandbox of the run: nothing is known against it, and nothing of an earlier invocation may run there. */
export const isSandboxFree = ({ sandbox, invocations }: Run): boolean =>
  sandbox !== null &&
  sandbox.resource !== null &&
  !sandbox.isLost &&
  !sandbox.hasRefused &&
  !sandbox.isSilent &&
  invocations.every(
    (each) =>
      each.sandbox !== sandbox.resource || (each.endedAt !== null && each.commands === "stopped"),
  );

/** Whether it lets nothing be put in it for longer than anyone waits. It may be alive for Resources, and another one is needed. */
export const isSilentForLong = ({ delay }: Occurrence, now: string): boolean =>
  delay?.reason.code === "sandbox-silent" && secondsBetween(delay.since, now) >= secondsToAbandon;
