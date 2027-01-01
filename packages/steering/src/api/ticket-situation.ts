import type { Fact, OpenNotice, TicketRef } from "./types.ts";

export type TicketSituation = {
  /** `ticket`: the reference, the URL or the `id`. `unreadable`: the record is damaged; decide nothing with it. */
  read(request: {
    readonly ticket: string;
  }): Promise<
    { readonly kind: "unknown" | "unreadable" } | ({ readonly kind: "known" } & KnownTicket)
  >;
  /** The tickets that have the label or an open unit. `source`: the name in the Definition; null for all. */
  list(request: { readonly source: string | null }): Promise<{
    readonly kind: "read";
    readonly sources: readonly ObservedSource[];
    readonly tickets: readonly (ListedTicket | DamagedTicket)[];
  }>;
};
export type ObservedSource = {
  readonly source: string;
  readonly readAt: string | null;
  readonly problem: Fact | null;
  /** The quota is low: only the tickets already observed are read. */
  readonly discoverySuspended: boolean;
};
export type Refusal = Fact & { readonly howToRetry: string; readonly since: string };
export type ListedTicket = {
  readonly ticket: TicketRef;
  readonly refusals: readonly Refusal[];
  readonly open: { readonly unit: string; readonly cycle: number } | null;
};
export type DamagedTicket = {
  readonly id: string;
  readonly reference: string;
  readonly unreadable: true;
};
export type KnownTicket = {
  readonly ticket: TicketRef;
  readonly source: string;
  readonly observedAt: string | null;
  readonly reading: {
    readonly state: "authorized" | "withdrawn" | "inconclusive";
    readonly fact: Fact | null;
  };
  readonly openUnit: string | null;
  readonly cycles: readonly {
    readonly cycle: number;
    readonly unit: string;
    readonly outcome: "delivered" | "canceled" | null;
    readonly endedAt: string | null;
  }[];
  readonly refusals: readonly Refusal[];
  /** Why it did not enter yet, when it is not a refusal: a reading that did not conclude, or an own label still to be removed. */
  readonly waitsToEnter: Fact | null;
  /**
   * `lines`: what the team may do, one for each exit, only as the Factory says it. `quoted`: what others wrote, whole and as it came: the agent, GitHub, or
   * the build of the image. `from`: whose it is, ready to be shown.
   */
  readonly notices: readonly (OpenNotice & {
    readonly what: string;
    readonly lines: readonly string[];
    readonly quoted: readonly { readonly from: string; readonly text: string }[];
  })[];
  /** The last 20. */
  readonly commands: readonly {
    readonly by: string;
    readonly at: string;
    readonly text: string;
    readonly state: "received" | "pending" | "accepted" | "refused";
    readonly result: string | null;
  }[];
  readonly effects: readonly TicketEffect[];
};
export type TicketEffect = {
  readonly type: "claim" | "notice" | "cancellation" | "admission-label" | "close";
  readonly state: "due" | "waiting" | "uncertain" | "exhausted" | "failed";
  readonly since: string;
  readonly nextAt: string | null;
  readonly fact: Fact | null;
};
