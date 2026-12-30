import type { Command, NotApplied } from "./types.ts";

export type ResourceActs = {
  /**
   * One more reading, now. It adds no sending. Only records the request: the work loop does it, also after the next start.
   * While there is nothing to read yet, or no key to read with, the reading waits for it.
   * The same command again gives the same answer, without a second reading.
   */
  verifyAgain(request: {
    readonly command: Command;
    readonly resource: string;
  }): Promise<{ readonly kind: "accepted" | "already-settled" | "unknown-resource" } | NotApplied>;
};
