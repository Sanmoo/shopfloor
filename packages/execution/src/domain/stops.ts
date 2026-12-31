import type {
  Fact,
  NativeDetails,
  Position,
  Risk,
  Spent,
  StopAct,
  StopCause,
  StopCode,
  StopDetails,
} from "../api/types.ts";
import { type Occurrence, type Run, unreadableDefinition } from "./run.ts";

/** What a change of the run takes from outside. */
export type Moment = { readonly now: string; readonly newId: () => string };

export type LimitCode = "time-exhausted" | "cost-exhausted" | "reserve-exhausted";
const limitStops: Readonly<Record<LimitCode, { text: string; acts: readonly StopAct[] }>> = {
  "time-exhausted": { text: "O tempo da atividade acabou.", acts: ["setLimit", "proceed"] },
  "cost-exhausted": {
    text: "O custo da atividade chegou ao limite.",
    acts: ["setLimit", "proceed"],
  },
  "reserve-exhausted": { text: "O limite total desta execução acabou.", acts: ["proceed"] },
};

export const spentOf = ({ occurrences }: Run): Spent =>
  occurrences.reduce(
    (total, { spent }) => ({
      seconds: total.seconds + spent.seconds,
      costMicroUsd: total.costMicroUsd + spent.costMicroUsd,
      unknownMessages: total.unknownMessages + spent.unknownMessages,
    }),
    { seconds: 0, costMicroUsd: 0, unknownMessages: 0 },
  );

const causeOf = (
  code: StopCode,
  fact: Fact,
  acts: readonly StopAct[],
  known: Partial<Pick<StopCause, "attempts" | "spent" | "limits" | "details" | "profiles">>,
): StopCause => ({
  code,
  fact,
  acts,
  attempts: null,
  spent: null,
  limits: null,
  details: null,
  profiles: [],
  ...known,
});

/**
 * `position` null: of the whole run. A second cause goes to the stop that is already open there. The stop says why nothing goes on, and
 * no delay does. When the requester asked for the end of the run, nothing stops any more.
 */
function stopWith(before: Run, position: Position | null, cause: StopCause, moment: Moment): Run {
  if (before.level.level === "ended") return before;
  const run = {
    ...before,
    occurrences: before.occurrences.map((each) =>
      position === null || each.position === position ? { ...each, delay: null } : each,
    ),
  };
  const open = run.stops.find((stop) => stop.position === position);
  if (open) {
    const isKnown = open.causes.some(({ code }) => code === cause.code);
    const causes = isKnown
      ? open.causes.map((each) => (each.code === cause.code ? cause : each))
      : [...open.causes, cause];
    return {
      ...run,
      stops: run.stops.map((stop) => (stop === open ? { ...stop, causes } : stop)),
    };
  }
  const step = run.occurrences.find((each) => each.position === position)?.step ?? null;
  const stop = { stop: moment.newId(), openedAt: moment.now, position, step, causes: [cause] };
  return { ...run, stops: [...run.stops, stop] };
}

/**
 * Takes these causes out of a stop. Without any other one, it is over. One that is not open any more stays so, whatever opened in its place.
 */
export function resolveCauses(
  run: Run,
  stop: string,
  isResolved: (cause: StopCause) => boolean,
): Run {
  const open = run.stops.find((each) => each.stop === stop);
  if (!open) return run;
  const causes = open.causes.filter((cause) => !isResolved(cause));
  if (causes.length === 0)
    return {
      ...run,
      stops: run.stops.filter((each) => each !== open),
      resolvedStops: [...run.resolvedStops, stop],
    };
  return { ...run, stops: run.stops.map((each) => (each === open ? { ...each, causes } : each)) };
}

/** The same, of whatever stops the activity. */
export const resolveAt = (
  run: Run,
  position: Position,
  isResolved: (cause: StopCause) => boolean,
): Run =>
  run.stops
    .filter((stop) => stop.position === position)
    .reduce((current, { stop }) => resolveCauses(current, stop, isResolved), run);

/** The open stops say the limits that hold now, after one of them changed. */
export const showLimits = (run: Run): Run => ({
  ...run,
  stops: run.stops.map((stop) => {
    const { minutes, costMicroUsd } =
      run.occurrences.find(({ position }) => position === stop.position)?.limits ?? run.reserve;
    const limits = { minutes, costMicroUsd };
    return {
      ...stop,
      causes: stop.causes.map((cause) => (cause.limits ? { ...cause, limits } : cause)),
    };
  }),
});

/** An operation of the loop that a defect may stop, by what the team knows it for. */
export type FailedOperation = Extract<StopDetails, { readonly kind: "operation" }>["operation"];
export const isFailureOf =
  (operation: FailedOperation) =>
  ({ details }: StopCause): boolean =>
    details?.kind === "operation" && details.operation === operation;

/** A defect that no answer foresees, again and again. The same stop when it fails once more. The attempt goes on. */
export const stopForDefect = (
  run: Run,
  position: Position,
  failed: { readonly operation: FailedOperation; readonly times: number },
  moment: Moment,
): Run =>
  stopWith(
    run,
    position,
    causeOf(
      "internal-failure",
      { code: "operation-failed", text: "Um defeito da Factory impediu esta etapa." },
      ["checkAgain"],
      { details: { kind: "operation", ...failed } },
    ),
    moment,
  );

/** The operation got to its end, and its defect stops nothing. What stopped the activity in the meantime is something else, and another stop. */
export function outliveDefect(
  run: Run,
  position: Position,
  operation: FailedOperation,
  moment: Moment,
): Run {
  const isDefect = isFailureOf(operation);
  const stop = run.stops.find((each) => each.position === position && each.causes.some(isDefect));
  if (!stop) return run;
  const causes = stop.causes.filter((cause) => !isDefect(cause));
  const outlived = resolveCauses(run, stop.stop, () => true);
  if (causes.length === 0) return outlived;
  const other = { ...stop, stop: moment.newId(), openedAt: moment.now, causes };
  return { ...outlived, stops: [...outlived.stops, other] };
}

/** No attempt is left. `last`: why the last one failed. */
export const stopForAttempts = (
  run: Run,
  { position, attempt, limits }: Occurrence,
  last: Fact,
  moment: Moment,
  details: StopDetails | null = null,
): Run =>
  stopWith(
    run,
    position,
    causeOf("attempts-exhausted", last, ["grantAttempt"], {
      attempts: { used: attempt, limit: limits.attempts },
      details,
    }),
    moment,
  );

/** No profile of the queue is left. */
export const stopForQueue = (
  run: Run,
  position: Position,
  profiles: StopCause["profiles"],
  moment: Moment,
): Run =>
  stopWith(
    run,
    position,
    causeOf(
      "queue-exhausted",
      { code: "no-model-answered", text: "Nenhum modelo da fila respondeu." },
      ["restartQueue"],
      { profiles },
    ),
    moment,
  );

/** A limit of the occurrence, or the one of the whole run, was reached. */
export function stopForLimit(
  run: Run,
  { position, spent, limits }: Occurrence,
  code: LimitCode,
  moment: Moment,
): Run {
  const { text, acts } = limitStops[code];
  const isOfRun = code === "reserve-exhausted";
  const { minutes, costMicroUsd } = isOfRun ? run.reserve : limits;
  const cause = causeOf(code, { code, text }, acts, {
    spent: isOfRun ? spentOf(run) : spent,
    limits: { minutes, costMicroUsd },
  });
  return stopWith(run, isOfRun ? null : position, cause, moment);
}

/** The attempt failed for good, and another one would do the same. */
export const stopForFailure = (
  run: Run,
  { position, attempt, limits }: Occurrence,
  fact: Fact,
  moment: Moment,
): Run =>
  stopWith(
    run,
    position,
    causeOf("failed", fact, ["grantAttempt"], {
      attempts: { used: attempt, limit: limits.attempts },
    }),
    moment,
  );

/** The agent used up the times in which it may correct the form of its result. */
export const stopForOutput = (
  run: Run,
  { position, attempt, limits }: Occurrence,
  fact: Fact,
  moment: Moment,
): Run =>
  stopWith(
    run,
    position,
    causeOf("output-invalid", fact, ["grantAttempt"], {
      attempts: { used: attempt, limit: limits.attempts },
    }),
    moment,
  );

/** What the agent did may be lost with the sandbox. Without an episode, nobody can accept the loss. The attempt goes on. */
export const stopForRisk = (run: Run, position: Position, risk: Risk, moment: Moment): Run =>
  stopWith(
    run,
    position,
    causeOf(
      "not-preserved",
      risk.cause,
      risk.episode === null ? ["checkAgain"] : ["checkAgain", "continueFromSafePoint"],
      { details: { kind: "risk", risk } },
    ),
    moment,
  );

/** What takes each one away. Only another answer of who publishes tells whether something was done. */
const publicationActs = {
  "native-held": ["checkAgain"],
  "native-refused": ["grantAttempt"],
  "native-unresolved": [],
} as const satisfies Partial<Readonly<Record<StopCode, readonly StopAct[]>>>;

export const publicationDetails = (details: NativeDetails | null): StopDetails => ({
  kind: "native",
  operation: "publish",
  details,
});

/** What was sent, or could not be, goes on only after somebody does something. */
export const stopForPublication = (
  run: Run,
  { position, attempt, limits }: Occurrence,
  {
    code,
    fact,
    details,
  }: {
    readonly code: keyof typeof publicationActs;
    readonly fact: Fact;
    readonly details: NativeDetails | null;
  },
  moment: Moment,
): Run =>
  stopWith(
    run,
    position,
    causeOf(code, fact, publicationActs[code], {
      attempts: code === "native-refused" ? { used: attempt, limit: limits.attempts } : null,
      details: publicationDetails(details),
    }),
    moment,
  );

/** The validation of the Definition keeps it from happening. */
export const stopForCondition = (run: Run, position: Position, moment: Moment): Run =>
  stopWith(
    run,
    position,
    causeOf(
      "condition-without-value",
      { code: "condition-without-value", text: "Uma condição do processo ficou sem valor." },
      [],
      {},
    ),
    moment,
  );

/** The agent may not use something that it needs, and another model would not help. The attempt goes on. */
export const stopForAccess = (
  run: Run,
  position: Position,
  { fact, resource }: { readonly fact: Fact; readonly resource: StopDetails },
  moment: Moment,
): Run =>
  stopWith(
    run,
    position,
    causeOf("access-blocked", fact, ["checkAgain"], { details: resource }),
    moment,
  );

/** What the activity needs cannot be prepared until somebody fixes it. The attempt goes on. */
export const stopForPreparation = (
  run: Run,
  position: Position,
  fact: Fact,
  details: StopDetails | null,
  moment: Moment,
): Run =>
  stopWith(
    run,
    position,
    causeOf("preparation-blocked", fact, ["checkAgain"], { details }),
    moment,
  );

export const missingAgent = (agent: string): Fact => ({
  code: "agent-missing",
  text: `A Definição aplicada não tem o agente ${agent}.`,
});

/** The applied Definition does not have the agent. No profile was tried. */
export const stopForMissingAgent = (
  run: Run,
  position: Position,
  agent: string,
  moment: Moment,
): Run =>
  stopWith(
    run,
    position,
    causeOf("queue-exhausted", missingAgent(agent), ["restartQueue"], {}),
    moment,
  );

/** The copy was damaged after the start. What the run did stays. */
export const stopForUnreadableProcess = (run: Run, moment: Moment): Run =>
  stopWith(run, null, unreadableDefinition, moment);
