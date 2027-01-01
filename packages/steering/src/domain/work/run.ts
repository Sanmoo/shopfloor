import type { Fact } from "../ticket/observation.ts";

/** What Execution says of a stop. What is not read here is kept too, as it came. */
export type Stop = {
  readonly stop: string;
  readonly causes: readonly {
    readonly code: string;
    readonly fact: Fact;
    readonly acts: readonly string[];
  }[];
};
export type Spent = {
  readonly seconds: number;
  readonly costMicroUsd: number;
  readonly unknownMessages: number;
};
/** Of a run that goes on, as Execution said the last time that somebody asked. */
export type Seen = {
  readonly spent: Spent;
  /** `waits-checks`: for the answer of a publication, and for nothing else. `stopped`: only a stop is left. `goes-on`: nothing holds it, and the next step is to begin. */
  readonly doing: "in-progress" | "waits-quota" | "waits-checks" | "stopped" | "goes-on";
  /** Only in `waits-quota`: when Execution tries again. */
  readonly until: string | null;
};
/** What Execution needs to begin a run. */
export type RunRequest = {
  readonly run: string;
  readonly unit: string;
  readonly definition: string;
  readonly process: string;
  readonly targets: readonly { readonly repository: string; readonly name: string }[];
  readonly reserve: { readonly minutes: number; readonly costMicroUsd: number };
  readonly allowedDestinations: readonly (readonly string[])[];
  readonly allocation: string;
  readonly files: readonly { readonly path: string; readonly text: string }[];
};
export type RunEnd = {
  readonly outcome: "complete" | "needsIntervention";
  /** What the process wants the team to see, as it came. */
  readonly show: readonly object[];
};
/** What could not be saved, in the sandbox that stays because of it. `episode`: null when Engineering still has to open one. */
export type Retained = {
  readonly allocation: string;
  readonly episode: string | null;
  readonly cause: Fact;
};
export type Over = { readonly outcome: "concluded" | "ended"; readonly spent: Spent };

/** One that was asked for. It stays after the run is over: its last events may still come, and each of them may come again. */
export type KnownRun = {
  readonly run: string;
  /** The number of its last event. Each run has its own numbers. */
  readonly heard: number;
  /** The one that it uses, or that keeps what could not be saved. */
  readonly allocation: string | null;
  /** The environment that it asks for. */
  readonly need: string | null;
  /** `act`: with which the Factory asked by itself to check again. Once for each stop, also if its causes change. */
  readonly stops: readonly { readonly stop: Stop; readonly act: string | null }[];
  /** null: it goes on. Execution may answer that it is over before its last event comes. */
  readonly over: Over | null;
  /** What only the last event says. null: it did not come yet. `end`: null when the run did not conclude. */
  readonly ending: { readonly end: RunEnd | null; readonly retained: Retained | null } | null;
};
