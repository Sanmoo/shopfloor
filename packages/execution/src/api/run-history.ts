import type { OccurrenceState, RunState } from "./run-situation.ts";
import type { EndCause, Entry, Spent, Value } from "./types.ts";

export type RunHistory = {
  /** Every run of the unit, in order. */
  read(request: {
    readonly unit: string;
  }): Promise<
    | { readonly kind: "unknown-unit" }
    | { readonly kind: "read"; readonly runs: readonly RecordedRun[] }
  >;
};
/** What the team sees of a run. `unreadable`: the record is damaged. */
export type RecordedRun =
  | { readonly run: string; readonly unreadable: true }
  | {
      readonly run: string;
      readonly unreadable: false;
      readonly definition: string;
      readonly process: string;
      readonly entry: Entry;
      readonly state: RunState;
      readonly startedAt: string;
      readonly finishedAt: string | null;
      readonly spent: Spent;
      readonly occurrences: readonly RecordedOccurrence[];
    };
export type RecordedOccurrence = {
  readonly step: string;
  readonly state: OccurrenceState;
  readonly spent: Spent;
  /** The words of the agent, as they came. The Factory did not write them: show them as they are, and never as its own. */
  readonly result: { readonly [name: string]: Value } | null;
  readonly acceptedAt: string | null;
  readonly attempts: readonly {
    readonly number: number;
    readonly invocations: readonly RecordedInvocation[];
  }[];
};
/** `end`: why it had to end. null: nobody asked it to. */
export type RecordedInvocation = {
  readonly invocation: string;
  readonly model: string;
  readonly turns: readonly { readonly from: string; readonly to: string | null }[];
  readonly end: EndCause | null;
  /** The ones that it made until now. */
  readonly calls: readonly { readonly tool: string; readonly count: number }[];
  /** `code`: why nobody can copy it. Both null: the invocation is not over, and what it is saying was not kept yet. */
  readonly session: {
    readonly session: string | null;
    readonly code: "session-missing" | "session-altered" | "session-unreadable" | null;
  };
  /** `model` null: none could be used. `outcome` null: it goes on. */
  readonly delegations: readonly {
    readonly agent: string;
    readonly model: string | null;
    readonly session: string | null;
    readonly from: string;
    readonly to: string | null;
    readonly outcome: "completed" | "failed" | "interrupted" | null;
  }[];
};
