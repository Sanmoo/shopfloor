import type { Withheld } from "./types.ts";

export type WorkRuns = {
  /**
   * Starts a run. Asking again with the same `run` and the same content gives the same answer, also after a crash; with other content,
   * `conflict`. `accepted`: the run is recorded and its first activity is due. It says nothing about when it starts.
   * Any other answer: nothing was recorded and nothing was spent.
   * A bound process that cannot be read is `accepted`, with a stop of cause `process-unreadable`.
   */
  implement(request: StartRequest): Promise<StartAnswer>;
};

export type StartRequest = {
  readonly run: string;
  readonly unit: string;
  /** The bound version, and the process in it. */
  readonly definition: string;
  readonly process: string;
  /** At least one: the repositories whose data the run takes. `name`: the target in the version of this request. */
  readonly targets: readonly { readonly repository: string; readonly name: string }[];
  /** Version 1. Both above zero, `minutes` whole. */
  readonly reserve: { readonly minutes: number; readonly costMicroUsd: number };
  /** Every list must allow a destination. No list: nothing is forbidden. */
  readonly allowedDestinations: readonly (readonly string[])[];
  readonly allocation: string | null;
  /** What the agents find in their inputs directory. `path` starts with `request/`. */
  readonly files: readonly { readonly path: string; readonly text: string }[];
};

export type StartAnswer =
  | { readonly kind: "accepted" }
  | { readonly kind: "conflict" }
  /** Another run of the unit is not final yet. */
  | { readonly kind: "unit-busy"; readonly run: string }
  /** Its level was set to `ended` before the start. */
  | { readonly kind: "already-ended" }
  | { readonly kind: "invalid"; readonly reason: string }
  | Withheld;
