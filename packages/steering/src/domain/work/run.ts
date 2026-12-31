import type { Fact } from "../ticket/observation.ts";

/** What Execution says of a stop. What is not read here is kept too, as it came. */
export type Stop = {
  readonly stop: string;
  readonly causes: readonly { readonly fact: Fact; readonly acts: readonly string[] }[];
};
export type Spent = {
  readonly seconds: number;
  readonly costMicroUsd: number;
  readonly unknownMessages: number;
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
