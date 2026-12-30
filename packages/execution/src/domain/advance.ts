import type { Position } from "../api/types.ts";
import type {
  AcceptedResult,
  Activity,
  ChooseStep,
  Condition,
  Decision,
  EndStep,
  Process,
  Reference,
  Step,
} from "./process.ts";

export type Recorded = {
  readonly results: ReadonlyMap<Position, AcceptedResult>;
  readonly decisions: ReadonlyMap<Position, Decision>;
};
export type Advance = {
  /** In the order of the text. */
  readonly due: readonly { readonly position: Position; readonly step: Activity }[];
  /** Only the new ones. */
  readonly decisions: readonly Decision[];
  readonly end: { readonly step: EndStep; readonly position: Position } | null;
  /** The `choose` with a condition that lacks a value. */
  readonly withoutValue: Position | null;
};
export type AdvanceFunction = (process: Process, entry: "implement", record: Recorded) => Advance;

/** What comes next in a process. It follows the whole path again each time, so what comes next depends only on what is recorded. */
export const advance: AdvanceFunction = (process, entry, record) => {
  const decisions: Decision[] = [];
  const accepted = new Map<string, AcceptedResult>();

  /** What stops the path in these steps. null: nothing, and what follows them comes next. */
  function follow(steps: readonly Step[], prefix: string): Partial<Advance> | null {
    for (const [index, step] of steps.entries()) {
      const stop = pass(step, `${prefix}${index}`);
      if (stop) return stop;
    }
    return null;
  }

  function pass(step: Step, position: Position): Partial<Advance> | null {
    switch (step.kind) {
      case "agent":
      case "publish": {
        const result = record.results.get(position);
        if (!result) return { due: [{ position, step }] };
        if (step.kind === "agent") accepted.set(step.name, result);
        return null;
      }
      case "choose": {
        const recorded = record.decisions.get(position);
        const chosen = recorded ? recorded.case : caseOf(step);
        if (chosen === null) return { withoutValue: position };
        if (!recorded) decisions.push({ position, case: chosen });
        return chosen === "otherwise"
          ? follow(step.otherwise.steps, `${position}/otherwise/`)
          : follow(step.cases[chosen]!.steps, `${position}/c${chosen}/`);
      }
      case "end":
        return { end: { step, position } };
    }
  }

  /** The first case that holds. null: a condition before it lacks a value. */
  function caseOf({ cases }: ChooseStep): Decision["case"] | null {
    for (const [index, { when }] of cases.entries()) {
      const isMet = holds(when);
      if (isMet === null) return null;
      if (isMet) return index;
    }
    return "otherwise";
  }

  /** null: it lacks a value. */
  function holds(condition: Condition): boolean | null {
    switch (condition.kind) {
      case "is": {
        const value = valueOf(condition.value);
        return value === null ? null : value === condition.expected;
      }
    }
  }

  function valueOf(reference: Reference): boolean | null {
    switch (reference.from) {
      case "change":
        return accepted.get(reference.step)?.change?.[reference.fact] ?? null;
      case "result":
        // No field of a result is true or false.
        return null;
    }
  }

  const stop = follow(process.entries[entry], "");
  return { due: [], decisions, end: null, withoutValue: null, ...stop };
};
