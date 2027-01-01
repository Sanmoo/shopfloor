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
   * The team gave up what `read` shows. Records the loss, closes the episode and, only then, has Resources let go of the sandbox. The same `act` again
   * gives the same answer. `already-closed`: the work was saved, or another act gave it up. Nothing is lost now, and nothing lets go of the sandbox.
   * Throws, and nothing is lost, while `discardable` is false: the activity may have begun again since `read`. Before asking again, `read` again: what
   * is at risk may not be what the team saw any more.
   */
  discarded(request: {
    readonly unit: string;
    readonly episode: string;
    readonly act: string;
  }): Promise<{ readonly kind: "recorded" | "already-closed" | "unknown-episode" }>;
};
