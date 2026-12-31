import type { Definition } from "@factory/definition/api/types";
import type { Fact, Position } from "../api/types.ts";
import { occurrenceAt } from "../domain/cessation.ts";
import { delays } from "../domain/delays.ts";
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

export type Change = (run: Run, moment: Moment) => Run;
/** One look of the work loop at one activity: what every step of it uses. */
export type Pass = {
  readonly id: string;
  readonly position: Position;
  /** As they are recorded now. */
  readonly run: () => Run;
  readonly occurrence: () => Occurrence;
  /** The answer of another module. When the loop stops, throws at once, without waiting for it. Throws `Held`, and asks nothing, after an order to stop. */
  readonly ask: <Answer>(call: () => Promise<Answer>) => Promise<Answer>;
  /** What an order, or the loss of the sandbox, makes of this look. null: it goes on. */
  readonly held: () => Over | null;
  /** Records why it waits, when the reason changed. What does not wait for an agent any more has no reason. */
  readonly wait: (reason: Fact, seconds?: number) => Over;
  /** Records a fact, whatever came in the meantime. */
  readonly record: (change: Change) => void;
  /** Records what begins something, unless an order to stop came in the meantime. */
  readonly begin: (change: Change) => Over | null;
  /** Records what an answer means, unless the attempt ended in the meantime. */
  readonly settle: (change: Change) => Over | null;
};

export function passOf(
  { id, position }: { readonly id: string; readonly position: Position },
  signal: AbortSignal,
  { runs, moment }: { readonly runs: RunRepository; readonly moment: () => Moment },
): Pass {
  const run = () => runs.find(id) as Run;

  function wait(reason: Fact, seconds = 60): Over {
    const known = run();
    if (!isWaitingForAgent(known, occurrenceAt(known, position))) return { again: undefined };
    const delayed = (current: Run) => delayFor(current, position, reason, moment().now);
    if (delayed(known) !== known) runs.update(id, delayed);
    return { again: { waitSeconds: seconds } };
  }

  function held(): Over | null {
    const current = run();
    const occurrence = occurrenceAt(current, position);
    const { attempt } = occurrence;
    const asked = { position, attempt, hasBalance: true, mustLeaveSandbox: false };
    const isDue = isWaitingForAgent(current, occurrence);
    if (isDue && mayStart(current, runs.restriction(), asked)) return null;
    return wait(current.level.level === "free" ? delays.stopping : delays.level);
  }

  return {
    id,
    position,
    run,
    occurrence: () => occurrenceAt(run(), position),
    async ask(call) {
      signal.throwIfAborted();
      const over = held();
      if (over) throw new Held(over);
      const { promise: stopped, reject } = Promise.withResolvers<never>();
      const stop = () => reject(signal.reason);
      signal.addEventListener("abort", stop);
      try {
        return await Promise.race([call(), stopped]);
      } finally {
        signal.removeEventListener("abort", stop);
      }
    },
    held,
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
