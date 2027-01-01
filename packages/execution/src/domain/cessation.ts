import type { EndCause, Fact, Position, Risk, StopDetails } from "../api/types.ts";
import type {
  FailureCategory,
  Invocation,
  KeptSession,
  RefusedDelivery,
  RequiredEnd,
} from "./invocation.ts";
import { mustCease, type Restriction } from "./recording.ts";
import type { Delivery, Occurrence, QuotaWait, Run, Sandbox } from "./run.ts";
import {
  stopForAccess,
  stopForAttempts,
  stopForFailure,
  stopForLimit,
  stopForOutput,
  stopForQueue,
  stopForRisk,
  type LimitCode,
  type Moment,
} from "./stops.ts";

type Queue = Exclude<Occurrence["queue"], null>;

/** A turn cut by a fall may have gone on for this long after its last mark. */
const secondsUnmarked = 60;
const secondsToAbandon = 600;

export const vanished: Fact = { code: "sandbox-vanished", text: "O ambiente sumiu." };

/** The stop that opens when nothing is left of a limit. */
export const limitEffects = {
  "occurrence-time": { stops: "time-exhausted" },
  "occurrence-cost": { stops: "cost-exhausted" },
  "reserve-time": { stops: "reserve-exhausted" },
  "reserve-cost": { stops: "reserve-exhausted" },
} as const satisfies Readonly<Record<string, { readonly stops: LimitCode }>>;

/** What each cause does to the attempt. null: it goes on, and another invocation serves it. */
const effects: Readonly<
  Record<
    Exclude<
      EndCause,
      "provider-failed" | "delegate-quota" | "not-started" | RefusedDelivery["cause"]
    >,
    { readonly fails: Fact } | { readonly stops: LimitCode } | null
  >
> = {
  delivered: null,
  level: null,
  installation: null,
  "controller-gone": null,
  "internal-failure": null,
  "sandbox-silent": null,
  "sandbox-lost": { fails: vanished },
  "agent-ended": {
    fails: { code: "agent-ended", text: "O agente parou sem entregar o resultado." },
  },
  ...limitEffects,
};

const notStarted: Fact = { code: "agent-not-started", text: "O agente não chegou a começar." };
const modelFailed: Fact = { code: "provider-failed", text: "O modelo falhou." };
/** Another attempt would send the same one. */
const requestRefused: Fact = { code: "request-refused", text: "O pedido ao modelo foi recusado." };
/** What makes the queue go on to the next profile, and why the one before it is out. */
export const profileFailures: Readonly<
  Record<Exclude<FailureCategory, "quota" | "request"> | "not-provisioned", Fact>
> = {
  credits: { code: "credits", text: "o provider pediu saldo extra, que a assinatura não cobre" },
  transient: { code: "transient", text: "sobrecarregado ou sem resposta" },
  "not-provisioned": { code: "not-provisioned", text: "credencial não configurada" },
  unknown: {
    code: "unknown",
    text: "falhou por um motivo que a Factory não reconhece: confira o login e o nome do modelo",
  },
};

const secondsBetween = (from: string, to: string) =>
  Temporal.Instant.from(from).until(to).total("seconds");

export const invocationOf = ({ invocations }: Run, id: string): Invocation | undefined =>
  invocations.find((invocation) => invocation.id === id);

const openTurn = (run: Run, id: string) =>
  invocationOf(run, id)?.turns.find(({ to }) => to === null);

export const changeInvocation = (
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

/** The next beginning reads the queue of models, and takes the first profile again. */
export const beginQueueAgain = (run: Run, position: Position): Run =>
  changeOccurrence(run, position, (each) => ({ ...each, queue: null }));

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

/** The same, when nobody saw it end: it may have gone on for a while after its last mark, and never beyond now. */
export function spendUnseenTime(run: Run, id: string, now: string): Run {
  const from = openTurn(run, id)?.markedAt;
  if (from === undefined) return run;
  const longest = Temporal.Instant.from(from).add({ seconds: secondsUnmarked });
  const until = longest.toString({ fractionalSecondDigits: 3 });
  return spendTimeUntil(run, id, until < now ? until : now, true);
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
  readonly queue: OfferedQueue | null;
};
/** The queue of models that an agent has now. null: nobody knows, or the agent is gone. */
export type OfferedQueue = { readonly id: string; readonly length: number };

/** By tool, in the order in which each one was first called. */
export function countsOf(calls: Left["calls"]): Invocation["calls"] {
  const counts = new Map<string, number>();
  for (const { tool } of calls) counts.set(tool, (counts.get(tool) ?? 0) + 1);
  return [...counts].map(([tool, count]) => ({ tool, count }));
}

/** Records the end of an invocation whose process is gone, and what its cause does. An invocation ends only once. */
export function endInvocation(run: Run, id: string, left: Left, moment: Moment): Run {
  const invocation = invocationOf(run, id);
  if (!invocation?.end || invocation.goneAt === null || invocation.endedAt !== null) return run;
  const { position, end, turns } = invocation;
  const activity = left.sessions.findLast(({ delegation }) => delegation === null);
  const ended = changeInvocation(run, id, (each) => ({
    ...each,
    endedAt: moment.now,
    session: activity?.session ?? null,
    delegations: each.delegations.map((delegation) => {
      const kept = left.sessions.findLast((one) => one.delegation === delegation.id);
      return {
        ...delegation,
        // One that nobody ended stopped with the turn. After a fall, `goneAt` is only when the Controller came back.
        to: delegation.to ?? turns.at(-1)!.to,
        outcome: delegation.outcome ?? "interrupted",
        session: kept ? { session: kept.session, digest: kept.digest } : null,
      };
    }),
    calls: countsOf(left.calls),
  }));
  const kept = changeOccurrence(ended, position, (each) => ({
    ...each,
    session: activity ? { session: activity.session, digest: activity.digest } : each.session,
  }));
  const spent = spendMessages(kept, position, left.messages);
  // The loss is already known, and the attempt goes on in another sandbox.
  if (end.cause === "sandbox-lost" && end.failsAttempt === false) return spent;
  const { model } = invocation.profile;
  const applied = applyCause(spent, { position, end, model, queue: left.queue }, moment);
  return failLost(applied, invocation.sandbox, moment);
}

/** What the refusal does, once no agent is left. */
export function applyRefusal(
  run: Run,
  position: Position,
  refused: RefusedDelivery,
  moment: Moment,
): Run {
  const occurrence = occurrenceAt(run, position);
  switch (refused.cause) {
    case "not-preserved":
      return stopForRisk(run, position, refused.risk, moment);
    case "integrity-lost":
      return stopForFailure(closeAttempt(run, position), occurrence, refused.fact, moment);
    case "output-rejected":
      return stopForOutput(closeAttempt(run, position), occurrence, refused.fact, moment);
  }
}

function applyCause(
  run: Run,
  {
    position,
    end,
    model,
    queue,
  }: {
    readonly position: Position;
    readonly end: RequiredEnd;
    readonly model: string;
    readonly queue: OfferedQueue | null;
  },
  moment: Moment,
): Run {
  if (end.cause === "provider-failed")
    return failModel(run, position, { ...end, model, queue }, moment);
  if (end.cause === "delegate-quota") return waitForQuota(run, position, end, moment.now);
  if (end.cause === "not-started") return failToStart(run, position, { model, end, queue }, moment);
  if (
    end.cause === "output-rejected" ||
    end.cause === "integrity-lost" ||
    end.cause === "not-preserved"
  )
    return applyRefusal(run, position, end, moment);
  const effect = effects[end.cause];
  if (effect === null) return run;
  if ("fails" in effect) return failAttempt(run, position, effect.fails, moment);
  return stopForLimit(run, occurrenceAt(run, position), effect.stops, moment);
}

function failToStart(
  run: Run,
  position: Position,
  {
    model,
    end: { failsAttempt, refusal },
    queue,
  }: {
    readonly model: string;
    readonly end: Extract<RequiredEnd, { cause: "not-started" }>;
    readonly queue: OfferedQueue | null;
  },
  moment: Moment,
): Run {
  if (refusal?.kind === "impeded") return stopForAccess(run, position, refusal, moment);
  if (!failsAttempt) return run;
  if (!refusal) return failAttempt(run, position, notStarted, moment);
  const failed = failAttempt(run, position, modelFailed, moment);
  const reason = profileFailures["not-provisioned"];
  return advanceQueue(failed, position, { agent: refusal.agent, model, reason, queue }, moment);
}

/** Without quota, the same attempt goes on when the model comes back. */
function failModel(
  run: Run,
  position: Position,
  {
    agent,
    model,
    category,
    queue,
  }: {
    readonly agent: string;
    readonly model: string;
    readonly category: FailureCategory;
    readonly queue: OfferedQueue | null;
  },
  moment: Moment,
): Run {
  if (category === "quota") return run;
  if (category === "request") {
    const closed = closeAttempt(run, position);
    return stopForFailure(closed, occurrenceAt(run, position), requestRefused, moment);
  }
  const failed = failAttempt(run, position, modelFailed, moment);
  return advanceQueue(
    failed,
    position,
    { agent, model, reason: profileFailures[category], queue },
    moment,
  );
}

/** Nobody works on it until one of these models comes back. It is not a failure: the attempt, and its place in the queue, stay as they are. */
const waitForQuota = (
  run: Run,
  position: Position,
  { agent, queue, models }: Omit<QuotaWait, "kind" | "since">,
  now: string,
): Run =>
  changeOccurrence(run, position, (each) => ({
    ...each,
    delay: null,
    waiting: { kind: "quota", since: now, agent, queue, models },
  }));

/** The occurrences that wait for quota. When the requester asked for the end of the run, nothing waits any more. */
export const quotaWaits = ({
  level,
  occurrences,
}: Run): readonly { readonly position: Position; readonly waiting: QuotaWait }[] =>
  level.level === "ended"
    ? []
    : occurrences.flatMap(({ position, waiting }) =>
        waiting?.kind === "quota" ? [{ position, waiting }] : [],
      );

export const endWait = (run: Run, position: Position): Run =>
  changeOccurrence(run, position, (each) => ({ ...each, waiting: null }));

/** No profile of the queue of the activity is left. When one of them only had no quota, it waits, and then begins again from the first one. */
export function endQueue(
  run: Run,
  position: Position,
  { agent, id, tried, withoutQuota }: Omit<Queue, "index"> & { readonly agent: string },
  moment: Moment,
): Run {
  if (withoutQuota.length === 0) return stopForQueue(run, position, tried, moment);
  const again = beginQueueAgain(run, position);
  return waitForQuota(again, position, { agent, queue: id, models: withoutQuota }, moment.now);
}

/** The next profile takes the place of the one that failed. A queue that is not the same any more begins again. */
function advanceQueue(
  run: Run,
  position: Position,
  failed: {
    readonly agent: string;
    readonly model: string;
    readonly reason: Fact;
    readonly queue: OfferedQueue | null;
  },
  moment: Moment,
): Run {
  const { queue } = occurrenceAt(run, position);
  if (queue === null || queue.id !== failed.queue?.id) return beginQueueAgain(run, position);
  const tried = [...queue.tried, { model: failed.model, reason: failed.reason }];
  const isOver = queue.index + 1 >= failed.queue.length;
  const index = isOver ? queue.index : queue.index + 1;
  const advanced = changeOccurrence(run, position, (each) => ({
    ...each,
    queue: { ...queue, index, tried },
  }));
  if (!isOver) return advanced;
  return endQueue(advanced, position, { ...queue, agent: failed.agent, tried }, moment);
}

export const occurrenceAt = ({ occurrences }: Run, position: Position): Occurrence =>
  occurrences.find((each) => each.position === position) as Occurrence;

/** Whether nobody may take the place of a delivery: it waits to be judged, or its result to be accepted. */
export const isHeld = (delivery: Delivery | null): boolean =>
  delivery !== null &&
  delivery.judgement?.kind !== "returned" &&
  delivery.judgement?.kind !== "discarded";

/** What only waited for a judgement goes with it. What came back stays: the next attempt has to know why. */
const closeAttempt = (run: Run, position: Position) =>
  changeOccurrence(run, position, (each) => ({
    ...each,
    isAttemptOpen: false,
    delivery: isHeld(each.delivery) ? discarded(each.delivery) : each.delivery,
  }));

export const discarded = (delivery: Delivery | null): Delivery | null =>
  delivery && { ...delivery, judgement: { kind: "discarded" } };

/** The open attempt ends without a result, and the next one begins alone, if there is one. One whose delivery was approved only waits for its result. */
export function failAttempt(
  run: Run,
  position: Position,
  fact: Fact,
  moment: Moment,
  details?: StopDetails,
): Run {
  const occurrence = occurrenceAt(run, position);
  if (!occurrence.isAttemptOpen || occurrence.delivery?.judgement?.kind === "approved") return run;
  const failed = closeAttempt(run, position);
  return occurrence.attempt < occurrence.limits.attempts
    ? failed
    : stopForAttempts(failed, occurrence, fact, moment, details);
}

/**
 * In a sandbox proved lost, the open attempts that used it fail. The one of an invocation that did not end waits for its end. When the team gave up
 * what was in it, nothing else is lost.
 */
function failLost(run: Run, resource: string, moment: Moment): Run {
  const { sandbox } = run;
  if (sandbox?.resource !== resource || !sandbox.isLost || sandbox.isDiscarded) return run;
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
  const noted = { ...run, sandbox: { ...sandbox, isLost, isSilent: situation === "verifying" } };
  if (!isBeingLeft(run)) return failLost(noted, resource, moment);
  // No attempt uses it any more. Engineering knows what to say of what was in it, and an answer that still comes may be from before.
  return isLost && sandbox.preservation?.answer !== "safe" ? saveAgain(noted) : noted;
}

/** Nothing begins in its sandbox any more, whatever orders come, and it goes on until nobody uses it. */
export const isBeingLeft = ({ sandbox }: Run): boolean => sandbox?.preservation?.isFinal === true;

/** Engineering is asked again: the new number makes it another question, and an answer to the one before does not count. */
export function saveAgain(run: Run): Run {
  const sandbox = run.sandbox!;
  const { position } = sandbox.user;
  return {
    ...changeOccurrence(run, position, (each) => ({
      ...each,
      preservations: each.preservations + 1,
    })),
    sandbox: { ...sandbox, preservation: { ...sandbox.preservation!, answer: null } },
  };
}

/** What may be lost with it, by the last answer of Engineering. */
export function riskIn({ preservation }: Sandbox): Risk | null {
  const answer = preservation?.answer ?? null;
  return answer === "safe" ? null : answer;
}

/** Nothing of it runs in the sandbox any more. */
export const proveCommands = (run: Run, id: string): Run =>
  changeInvocation(run, id, (each) => ({ ...each, commands: "stopped" }));

/** Whether somebody asked it to end 10 minutes ago, or more: what is not proved by then may never be. */
export const isOverdue = ({ end }: Invocation, now: string): boolean =>
  end !== null && secondsBetween(end.at, now) >= secondsToAbandon;

/** Only when it is overdue. The sandbox has to be left. */
export const abandonCommands = (run: Run, id: string, now: string): Run =>
  changeInvocation(run, id, (each) =>
    isOverdue(each, now) ? { ...each, commands: "abandoned" } : each,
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
