import type { Fact, Position, Spent, StopAct, StopCause, StopCode } from "../api/types.ts";
import type { Occurrence, Run } from "./run.ts";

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
  known: Partial<Pick<StopCause, "attempts" | "spent" | "limits">>,
): StopCause => ({
  code,
  fact,
  acts,
  attempts: null,
  spent: null,
  limits: null,
  ...known,
  profiles: [],
  details: null,
});

/** `position` null: of the whole run. A second cause goes to the stop that is already open there. */
function stopWith(run: Run, position: Position | null, cause: StopCause, moment: Moment): Run {
  const open = run.stops.find((stop) => stop.position === position);
  if (open) {
    const causes = [...open.causes.filter(({ code }) => code !== cause.code), cause];
    return {
      ...run,
      stops: run.stops.map((stop) => (stop === open ? { ...stop, causes } : stop)),
    };
  }
  const step = run.occurrences.find((each) => each.position === position)?.step ?? null;
  const stop = { stop: moment.newId(), openedAt: moment.now, position, step, causes: [cause] };
  return { ...run, stops: [...run.stops, stop] };
}

/** No attempt is left. `last`: why the last one failed. */
export const stopForAttempts = (
  run: Run,
  { position, attempt, limits }: Occurrence,
  last: Fact,
  moment: Moment,
): Run =>
  stopWith(
    run,
    position,
    causeOf("attempts-exhausted", last, ["grantAttempt"], {
      attempts: { used: attempt, limit: limits.attempts },
    }),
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
