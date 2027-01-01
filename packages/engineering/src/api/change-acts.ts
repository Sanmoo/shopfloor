import type { Command, NotApplied } from "./types.ts";

export type ChangeActs = {
  /** One more final preservation on the sandbox of an open episode, after its run ended. Only records the request: the work loop does it, also after
   *  the next start, and while the Installation stops. The result is in change-situation: `lastTriedAt`, or the end of the episode. */
  preserveAgain(request: {
    readonly command: Command;
    readonly unit: string;
    readonly episode: string;
  }): Promise<
    | { readonly kind: "accepted" | "already-closed" | "run-still-open" | "unknown-episode" }
    | NotApplied
  >;
  /** One reading outside the calendar of an effect without outcome. Sends only when the effect is a blocked write of the comment. Only records the request. */
  checkAgain(request: {
    readonly command: Command;
    readonly unit: string;
    readonly effect: string;
  }): Promise<{ readonly kind: "accepted" | "already-settled" | "unknown-effect" } | NotApplied>;
};
