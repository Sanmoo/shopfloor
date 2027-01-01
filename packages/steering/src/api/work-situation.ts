import type { Fact, OpenNotice, TicketRef } from "./types.ts";

export type WorkSituation = {
  /** Only the reference of the unit: a ticket has several Works, listed in `cycles`. */
  read(request: {
    readonly unit: string;
  }): Promise<
    { readonly kind: "unknown" | "unreadable" } | ({ readonly kind: "known" } & KnownWork)
  >;
  /**
   * `active`: every Work not ended, the ones being canceled too, in the order of the queue. `ended`: the last one first.
   * `needs-person`: active with an open notice whose `who` is not `nobody`, or in `interrupted` or `waits-review`; and ended with progress
   * that could not be saved, which holds the slot. The oldest first. `limit`: at most that many; null for all.
   */
  list(request: {
    readonly state: "active" | "ended" | "needs-person";
    readonly limit: number | null;
  }): Promise<{
    readonly kind: "read";
    readonly works: readonly (WorkSummary | DamagedWork)[];
  }>;
};
export type WorkStatus = {
  readonly code: WorkStatusCode;
  readonly text: string;
  readonly since: string;
};
export type WorkStatusCode =
  | "delivered"
  | "canceled"
  | "canceling"
  | "interrupted"
  | "running"
  | "waits-person"
  | "waits-reading"
  | "waits-quota"
  | "queued"
  | "waits-checks"
  | "waits-review";
/** `position` null: it does not compete now. `waitsFor`: why it did not start yet. */
export type Queue = { readonly position: number | null; readonly waitsFor: Fact | null };
export type WorkOutcome = {
  readonly kind: "delivered" | "canceled";
  readonly cause: Fact;
  readonly at: string;
};
/** `unknownMessages` cost an unknown amount: show them next to the money, never as zero. */
export type WorkSpent = {
  readonly seconds: number;
  readonly costMicroUsd: number;
  readonly unknownMessages: number;
};
export type WorkSummary = {
  readonly unit: string;
  readonly ticket: TicketRef;
  readonly cycle: number;
  readonly status: WorkStatus;
  readonly queue: Queue | null;
  readonly outcome: WorkOutcome | null;
  readonly spent: WorkSpent;
  readonly pullRequest: { readonly number: number; readonly url: string } | null;
  readonly notices: readonly OpenNotice[];
  /** Since when an ended Work keeps progress that could not be saved. */
  readonly retainedSince: string | null;
};
export type DamagedWork = { readonly unit: string; readonly unreadable: true };
export type KnownWork = {
  readonly ticket: TicketRef;
  readonly cycle: number;
  readonly status: WorkStatus;
  readonly outcome: WorkOutcome | null;
  /** The run already asked for and not final yet. */
  readonly currentRun: string | null;
  readonly restrictions: readonly (Fact & { readonly since: string })[];
  readonly queue: Queue | null;
  readonly limits: { readonly minutes: number; readonly costMicroUsd: number };
  readonly spent: WorkSpent;
  readonly balance: { readonly minutes: number; readonly costMicroUsd: number };
  /** The steps that are failing. `nextAt` null: it stopped, and only `check` tries again. */
  readonly steps: readonly {
    readonly step: WorkStep;
    readonly failures: number;
    readonly nextAt: string | null;
    readonly fact: Fact;
  }[];
  readonly strayIntegration: { readonly pullRequest: number; readonly branch: string } | null;
  readonly discards: readonly {
    readonly by: string;
    readonly at: string;
    readonly lost: readonly string[];
  }[];
  /** The whole lines that would be accepted now for this Work, ready to copy: `factory ticket 'acme/app#41' cancel`. */
  readonly acts: readonly string[];
};
export type WorkStep =
  | "slot"
  | "register-unit"
  | "start-run"
  | "level"
  | "reserve"
  | "environment"
  | "check-again"
  | "continue-from-safe-point"
  | "block"
  | "end-unit"
  | "end-run-unit"
  | "release-slot"
  | "discard"
  | "integration"
  | "read-change";
