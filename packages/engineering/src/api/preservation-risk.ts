import type { Commit, Fact } from "./types.ts";

export type PreservationRisk = {
  /** What a discard of that episode would lose. `dataMissing`: there may be more than `atRisk` shows. `discardable` false: the activity still works in that sandbox. */
  read(request: { readonly unit: string; readonly episode: string }): Promise<
    | {
        readonly kind: "open";
        readonly safePoint: string | null;
        readonly atRisk: readonly Commit[];
        readonly dataMissing: boolean;
        readonly cause: Fact;
        readonly discardable: boolean;
      }
    | { readonly kind: "closed" }
    | { readonly kind: "unknown-episode" }
  >;
  /**
   * Only after Resources removed the protection. Records the loss and closes the episode. The same `act` again gives the same answer. Throws, and
   * nothing is lost, while `discardable` is false: the activity may have begun again since `read`. Ask again with the same `act`.
   */
  discarded(request: {
    readonly unit: string;
    readonly episode: string;
    readonly act: string;
  }): Promise<{ readonly kind: "recorded" | "already-closed" | "unknown-episode" }>;
};
