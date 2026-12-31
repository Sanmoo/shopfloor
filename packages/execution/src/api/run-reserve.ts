import type { Final, Withheld } from "./types.ts";

export type RunReserve = {
  /** Absolute values, zero included, below what was spent included. Also for a run not started yet. Resumes nothing: see stop-acts.proceed. */
  set(request: {
    readonly run: string;
    readonly version: number;
    readonly minutes: number;
    readonly costMicroUsd: number;
  }): Promise<
    | { readonly kind: "set" | "not-newer" }
    | { readonly kind: "invalid"; readonly reason: string }
    | Final
    | Withheld
  >;
};
