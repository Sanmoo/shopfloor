/** A run, a unit and a stop are UUIDs. A run is made by the requester. */

/** Where the occurrence is in the text of the process: `0`, `1/c0/0`, `1/otherwise/0`. The name of a step never identifies it. */
export type Position = string;

/** `text` is ready to be shown. `code` is for a program. */
export type Fact = { readonly code: string; readonly text: string };

/** `unknownMessages` cost an unknown amount: show them next to the money, never as zero. */
export type Spent = {
  readonly seconds: number;
  readonly costMicroUsd: number;
  readonly unknownMessages: number;
};

export type Level = "free" | "suspended" | "interrupted" | "ended";

/** The operating condition does not let the act in now. Nothing was recorded: ask again later. */
export type Withheld = { readonly kind: "withheld" };

export type Value =
  | null
  | boolean
  | number
  | string
  | readonly Value[]
  | { readonly [name: string]: Value };

export type Stop = {
  readonly stop: string;
  readonly openedAt: string;
  /** Null: the whole run. */
  readonly position: Position | null;
  readonly step: string | null;
  /** The ones still to resolve. */
  readonly causes: readonly StopCause[];
};
export type StopCause = {
  readonly code: StopCode;
  readonly fact: Fact;
  /** What resolves it. Empty: only ending the run. */
  readonly acts: readonly StopAct[];
  readonly attempts: { readonly used: number; readonly limit: number } | null;
  readonly spent: Spent | null;
  readonly limits: {
    readonly minutes: number | null;
    readonly costMicroUsd: number | null;
  } | null;
  /** The profiles tried. */
  readonly profiles: readonly { readonly model: string; readonly reason: Fact }[];
  /** No cause has them yet. */
  readonly details: null;
};
export type StopCode =
  | "attempts-exhausted"
  | "process-unreadable"
  | "time-exhausted"
  | "cost-exhausted"
  | "reserve-exhausted";
export type StopAct = "grantAttempt" | "checkAgain" | "proceed" | "setLimit";

/** Why an invocation had to end. */
export type EndCause =
  | "level"
  | "installation"
  | "occurrence-time"
  | "occurrence-cost"
  | "reserve-time"
  | "reserve-cost"
  | "sandbox-lost"
  | "sandbox-silent"
  | "agent-ended"
  | "not-started"
  | "internal-failure"
  | "controller-gone";
