import type { Commit, Fact, PendingEffect } from "./types.ts";

export type ChangeSituation = {
  /** From the records. `readAt`: the last reading of the pull request. `unreadable`: the record is damaged; decide nothing with it. */
  read(request: {
    readonly unit: string;
  }): Promise<
    | { readonly kind: "unknown-unit" | "unreadable" }
    | ({ readonly kind: "known"; readonly readAt: string | null } & KnownChange)
  >;
};
export type KnownChange = {
  /** `tip`: the last commit. */
  readonly versions: readonly {
    readonly number: number;
    readonly tip: string;
    readonly promotedAt: string;
  }[];
  /** The version whose tip is confirmed on GitHub. */
  readonly publishedVersion: number | null;
  readonly pullRequest: { readonly number: number; readonly url: string } | null;
  /**
   * The commits that are kept, each with all that is behind it, from the oldest to the newest. Also the refused ones and, last of all, the ones that
   * stayed aside: one of these leaves when another has it behind. A version may be here too. Without any, and without a version, nothing is kept.
   */
  readonly points: readonly string[];
  /** The open ones. `lastTriedAt`: when the last attempt to save it ended, after its three steps. It starts as `openedAt`. */
  readonly episodes: readonly {
    readonly episode: string;
    readonly openedAt: string;
    readonly cause: Fact;
    readonly lastTriedAt: string;
  }[];
  /**
   * One for each cause, as it is known now: whoever learns more corrects one, or takes it back. `dataMissing`: more may be lost than what `cause`
   * and `lost` say.
   */
  readonly losses: readonly {
    readonly at: string;
    readonly cause: Fact;
    readonly lost: readonly Commit[];
    readonly dataMissing: boolean;
  }[];
  /** Everything of the unit without outcome, also an integration still to be determined and a blocked write of the comment. */
  readonly effects: readonly PendingEffect[];
};
