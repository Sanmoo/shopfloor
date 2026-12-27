import type { Clock } from "../clock/index.ts";
import { describe, type Log } from "../log/index.ts";
import { delay, internalFailure, type Series } from "../retry/index.ts";
import type { Database } from "../sqlite/index.ts";
import {
  allFailures,
  eraseFailure,
  findFailure,
  markTold,
  noticeOf,
  postpone,
  saveFailure,
  textOf,
  untoldFailures,
  type Failure,
} from "./failures.ts";

export { failures, failuresTable, forget, renew, type Failure } from "./failures.ts";
export type Operation = {
  name: string; // 'publish-notice'
  mark: string; // what is pending: a version, a number, an instant
  series?: Series; // default: internalFailure
  stopsWhenExhausted?: boolean; // after the fifth repetition fails, waits for `renew` or for the next start
  run(signal: AbortSignal): Promise<void | { waitSeconds: number }>;
};
export type Plan = { due: readonly Operation[]; next?: Temporal.Instant };

const longestSleep = 60_000;
const unaskedLimit = 24 * 60 * 60_000;
// `plan` fails and is repeated like an operation. `objects` is the plan of the object `module`.
const planning = { name: "plan" };
const keyOf = (object: string, operation: string) => JSON.stringify([object, operation]);

export function startWorkLoop(deps: {
  objects(): readonly string[]; // ['w1', 'E8', 'E8/cessation', 'github-cycle']
  plan(object: string, now: Temporal.Instant): Plan; // reads only its own database, and never waits
  database: Database;
  clock: Clock;
  log: Log;
  exhausted?(failure: Failure): Promise<void>;
}): { wake(object?: string): void; stop(): Promise<void> } {
  const { database, clock, log } = deps;
  const stopping = new AbortController();
  /** Ends the current sleep. */
  let awake = new AbortController();
  /** The instant of the last look, in both clocks. */
  let looked = { now: clock.now(), elapsed: clock.elapsed() };
  /** The objects with an operation in progress. */
  const running = new Map<string, { wasWoken: boolean }>();
  /** The operations that ended, until a look records what it means. */
  const ended = new Map<
    string,
    { object: string; operation: Operation; threw?: { error: unknown } }
  >();
  /** The operations that asked to wait. `until` is of `elapsed`. */
  const waits = new Map<string, { object: string; until: number }>();
  /** For how many milliseconds, since this start, nobody asks for an operation that failed. */
  let unasked = new Map<string, number>();
  /** The next instant of what this start found exhausted, until it fails again: it does not wait. */
  const started = textOf(looked.now);
  for (const failure of allFailures(database))
    if (failure.exhausted) postpone(database, failure, started);

  function fail(object: string, operation: Pick<Operation, "name" | "series">, error: unknown) {
    const { name, series = internalFailure } = operation;
    log({ code: "operation-failed", object, operation: name, error });
    // What breaks from `stop` on may have broken because of it.
    if (stopping.signal.aborted) return;
    const done = findFailure(database, object, name)?.times ?? 0;
    saveFailure(database, {
      object,
      operation: name,
      times: done + 1,
      firstAt: textOf(looked.now),
      // After the end of the series, any instant but `started`.
      nextAt: textOf(looked.now.add({ seconds: delay(series, done) ?? 1 })),
      message: describe(error),
    });
  }

  function isReady(object: string, operation: Omit<Operation, "mark" | "run">): boolean {
    const { name, series = internalFailure } = operation;
    if (waits.has(keyOf(object, name))) return false;
    const failure = findFailure(database, object, name);
    // Zero times is what `renew` leaves.
    if (failure === undefined || failure.times === 0 || failure.nextAt === started) return true;
    const interval = delay(series, failure.times - 1);
    if (interval === null || (failure.exhausted && operation.stopsWhenExhausted)) return false;
    const missing = looked.now.until(failure.nextAt).total("seconds");
    // More than the interval only if the clock went back.
    if (missing > interval)
      postpone(database, failure, textOf(looked.now.add({ seconds: interval })));
    return missing <= 0;
  }

  /** What `plan` or `objects` answers, or nothing while it is broken. */
  function read<T>(object: string, work: () => T): T | undefined {
    if (!isReady(object, planning)) return undefined;
    let answer: T;
    try {
      answer = work();
    } catch (error) {
      fail(object, planning, error);
      return undefined;
    }
    eraseFailure(database, object, planning.name);
    return answer;
  }

  /** What is due of each object. The unread ones are those whose plan is broken. */
  function readPlans() {
    const due = new Map<string, readonly Operation[]>();
    const nexts: Temporal.Instant[] = [];
    const objects = read("module", () => deps.objects());
    const unread = new Set(objects);
    for (const object of unread) {
      const plan = read(object, () => deps.plan(object, looked.now));
      if (plan === undefined) continue;
      unread.delete(object);
      due.set(object, plan.due);
      if (plan.next) nexts.push(plan.next);
    }
    return { due, nexts, isUnread: (object: string) => !objects || unread.has(object) };
  }

  /** What ended has advanced, unless it threw or is still due with the same mark. */
  function settle({ due, isUnread }: ReturnType<typeof readPlans>) {
    for (const [key, { object, operation, threw }] of ended) {
      if (!threw && isUnread(object)) continue;
      const { name, mark } = operation;
      const isStillDue = due
        .get(object)
        ?.some((other) => other.name === name && other.mark === mark);
      if (threw) fail(object, operation, threw.error);
      else if (!isStillDue) eraseFailure(database, object, name);
      else if (!stopping.signal.aborted)
        fail(object, operation, new Error(`it ended, and the mark ${mark} is still due`));
      ended.delete(key);
    }
  }

  function notice(failure: Failure): Operation {
    return {
      name: noticeOf(failure.operation),
      mark: String(failure.times),
      async run() {
        await deps.exhausted?.(failure);
        markTold(database, failure);
      },
    };
  }

  function start(object: string, operation: Operation) {
    const key = keyOf(object, operation.name);
    const turn = { wasWoken: false };
    running.set(object, turn);
    const leave = () => {
      running.delete(object);
      awake.abort();
    };
    Promise.try(() => operation.run(stopping.signal)).then(
      (answer) => {
        if (answer) {
          const seconds = turn.wasWoken ? 1 : answer.waitSeconds;
          waits.set(key, { object, until: clock.elapsed() + seconds * 1000 });
        } else {
          ended.set(key, { object, operation });
        }
        leave();
      },
      (error: unknown) => {
        ended.set(key, { object, operation, threw: { error } });
        leave();
      },
    );
  }

  /** Erases the failures that nobody asks for during 24 h in a row. The time with the plan broken does not count. */
  function eraseUnasked({ due, isUnread }: ReturnType<typeof readPlans>, sinceLast: number) {
    const before = unasked;
    unasked = new Map();
    for (const { object, operation } of allFailures(database)) {
      if (due.get(object)?.some(({ name }) => name === operation)) continue;
      const key = keyOf(object, operation);
      const ms = (before.get(key) ?? 0) + (isUnread(object) ? 0 : sinceLast);
      if (ms >= unaskedLimit) eraseFailure(database, object, operation);
      else unasked.set(key, ms);
    }
  }

  /** Records what ended, reads what is pending and starts it. Answers for how long to sleep. */
  function look(): number {
    const sinceLast = clock.elapsed() - looked.elapsed;
    looked = { now: clock.now(), elapsed: clock.elapsed() };
    for (const [key, { until }] of waits) if (until <= looked.elapsed) waits.delete(key);

    const plans = readPlans();
    settle(plans);
    const { due, nexts } = plans;
    for (const failure of untoldFailures(database)) {
      due.set(failure.object, [notice(failure), ...(due.get(failure.object) ?? [])]);
    }
    eraseUnasked(plans, sinceLast);

    for (const [object, operations] of due) {
      if (stopping.signal.aborted || running.has(object)) continue;
      const operation = operations.find((candidate) => isReady(object, candidate));
      if (operation) start(object, operation);
    }

    const instants = [...nexts, ...allFailures(database).map(({ nextAt }) => nextAt)];
    const missing = [
      ...instants.map((instant) => looked.now.until(instant).total("milliseconds")),
      ...[...waits.values()].map(({ until }) => until - looked.elapsed),
    ];
    return Math.min(longestSleep, ...missing.filter((ms) => ms > 0));
  }

  async function work() {
    let ms = 0;
    do {
      await clock.sleep(ms, awake.signal);
      awake = new AbortController();
      try {
        ms = look();
      } catch (error) {
        // What was not recorded is still in `ended`, for the next look.
        log({ code: "work-loop-failed", error });
        ms = longestSleep;
      }
    } while (!stopping.signal.aborted || running.size > 0);
  }
  const worked = work();

  return {
    wake(object) {
      const isMeant = (other: string) => object === undefined || other === object;
      for (const [key, wait] of waits) if (isMeant(wait.object)) waits.delete(key);
      for (const [other, turn] of running) if (isMeant(other)) turn.wasWoken = true;
      awake.abort();
    },
    stop() {
      stopping.abort();
      awake.abort();
      return worked;
    },
  };
}
