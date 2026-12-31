import type { Definition } from "@factory/definition/api/types";
import type { Fact, Position } from "../api/types.ts";
import { without } from "../domain/beginning.ts";
import { invocationOf, isSandboxFree, occurrenceAt } from "../domain/cessation.ts";
import { delays } from "../domain/delays.ts";
import { hasBalance, stopWithoutBalance } from "../domain/limits.ts";
import { delayFor, isWaitingForAgent } from "../domain/preparation.ts";
import type { AgentStep } from "../domain/process.ts";
import { mayStart } from "../domain/recording.ts";
import type { Occurrence, Run } from "../domain/run.ts";
import type { Moment } from "../domain/stops.ts";
import type { RunRepository } from "./ports.ts";

/** The activity does not go on now. `again`: when to ask again. undefined: what is recorded says what comes next. */
export type Over = { readonly again: { readonly waitSeconds: number } | undefined };
export const isOver = <Step extends object>(step: Step | Over): step is Over => "again" in step;

/** The activity, as the bound version of the run describes it. */
export type BoundActivity = { readonly step: AgentStep; readonly definition: Definition };

/** Thrown instead of a question: what came in the meantime does not let the activity go on. */
export class Held extends Error {
  readonly over: Over;
  constructor(over: Over) {
    super("the activity may not go on");
    this.over = over;
  }
}

/** The answer, or the reason of the signal as soon as the loop stops: nobody waits for the answer then. */
export async function unlessStopped<Answer>(
  signal: AbortSignal,
  call: () => Promise<Answer>,
): Promise<Answer> {
  signal.throwIfAborted();
  const { promise: stopped, reject } = Promise.withResolvers<never>();
  const stop = () => reject(signal.reason);
  signal.addEventListener("abort", stop);
  try {
    return await Promise.race([call(), stopped]);
  } finally {
    signal.removeEventListener("abort", stop);
  }
}

/** The operation, or nothing as soon as the loop stops: nobody waits for what it asked. */
export async function endingWith<Answer>(
  signal: AbortSignal,
  operation: () => Promise<Answer>,
): Promise<Answer | undefined> {
  try {
    return await operation();
  } catch (error) {
    if (signal.aborted && error === signal.reason) return undefined;
    throw error;
  }
}

/** One look, until its end, or until what came in the meantime does not let it go on. */
export async function untilHeld(look: () => Promise<Over>): Promise<Over["again"]> {
  try {
    return (await look()).again;
  } catch (error) {
    if (error instanceof Held) return error.over.again;
    throw error;
  }
}

export type Change = (run: Run, moment: Moment) => Run;
/** One look of the work loop at one activity: what every step of it uses. */
export type Pass = {
  readonly id: string;
  readonly position: Position;
  /** The loop stops. */
  readonly signal: AbortSignal;
  /** As they are recorded now. */
  readonly run: () => Run;
  readonly occurrence: () => Occurrence;
  /** The answer of another module. When the loop stops, throws at once, without waiting for it. Throws `Held`, and asks nothing, after an order to stop. */
  readonly ask: <Answer>(call: () => Promise<Answer>) => Promise<Answer>;
  /** What an order, or the loss of the sandbox, makes of this look. null: it goes on. */
  readonly held: () => Over | null;
  /** Whether nothing goes to the sandbox now: it does not answer, or something of before may still run there. null: it is free. */
  readonly occupied: () => Over | null;
  /** Whether nothing is left of a limit, which stops it. null: there is balance. */
  readonly spent: () => Over | null;
  /** All of them, without waiting for anyone. null: an agent may work in the sandbox now. */
  readonly mayWork: () => Over | null;
  /** The same look, now that it began this invocation: its checks do not count it as another one, and hold when it was asked to end. */
  readonly serving: (invocation: string) => Pass;
  /** Records why it waits, when the reason changed. What is not due any more has no reason. */
  readonly wait: (reason: Fact, seconds?: number) => Over;
  /** Records a fact, whatever came in the meantime. */
  readonly record: (change: Change) => void;
  /** Records what begins something, unless an order to stop came in the meantime. */
  readonly begin: (change: Change) => Over | null;
  /** Records what an answer means, unless the attempt ended in the meantime. */
  readonly settle: (change: Change) => Over | null;
};

export function passOf(
  {
    id,
    position,
    invocation,
  }: { readonly id: string; readonly position: Position; readonly invocation?: string },
  signal: AbortSignal,
  deps: {
    readonly runs: RunRepository;
    readonly moment: () => Moment;
    /** Whether the activity still waits for what the look begins. Without it, an agent. */
    readonly isDue?: typeof isWaitingForAgent;
  },
): Pass {
  const { runs, moment, isDue = isWaitingForAgent } = deps;
  const run = () => runs.find(id) as Run;
  const others = () => without(run(), invocation);

  function wait(reason: Fact, seconds = 60): Over {
    const known = others();
    if (!isDue(known, occurrenceAt(known, position))) return { again: undefined };
    const delayed = (current: Run) => delayFor(current, position, reason, moment().now);
    if (delayed(known) !== known) runs.update(id, delayed);
    return { again: { waitSeconds: seconds } };
  }

  function held(): Over | null {
    const current = others();
    const occurrence = occurrenceAt(current, position);
    const { attempt } = occurrence;
    const asked = { position, attempt, hasBalance: true, mustLeaveSandbox: false };
    if (!isDue(current, occurrence) || !mayStart(current, runs.restriction(), asked))
      return wait(current.level.level === "free" ? delays.stopping : delays.level);
    const isOver = invocation !== undefined && invocationOf(run(), invocation)?.end !== null;
    return isOver ? { again: undefined } : null;
  }

  function occupied(): Over | null {
    const known = others();
    if (isSandboxFree(known)) return null;
    return wait(known.sandbox!.isSilent ? delays.silent : delays.commands);
  }

  function spent(): Over | null {
    if (hasBalance(run(), position)) return null;
    runs.update(id, (current) => stopWithoutBalance(current, position, moment()));
    return { again: undefined };
  }

  return {
    id,
    position,
    signal,
    run,
    occurrence: () => occurrenceAt(run(), position),
    async ask(call) {
      return await unlessStopped(signal, async () => {
        const over = held();
        if (over) throw new Held(over);
        return await call();
      });
    },
    held,
    occupied,
    spent,
    mayWork: () => held() ?? occupied() ?? spent(),
    serving: (begun) => passOf({ id, position, invocation: begun }, signal, deps),
    wait,
    record: (change) => runs.update(id, (current) => change(current, moment())),
    begin(change) {
      const over = held();
      if (!over) runs.update(id, (current) => change(current, moment()));
      return over;
    },
    settle(change) {
      let over = null as Over | null;
      runs.update(id, (current) => {
        if (occurrenceAt(current, position).isAttemptOpen) return change(current, moment());
        over = { again: undefined };
        return current;
      });
      return over;
    },
  };
}
