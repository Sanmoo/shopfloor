import type { Level, Withheld } from "./types.ts";

export type RunControl = {
  /**
   * Absolute value. `version` grows with each change the requester makes. Also for a run not started yet: it is kept and holds when the
   * start arrives. From the answer on, `interrupted` and `ended` let nothing start and no result be accepted; the agents stop right after.
   * `ended` never goes back: any later version gets `not-newer`. A stricter level is taken also while the Installation stops.
   */
  setLevel(request: {
    readonly run: string;
    readonly version: number;
    readonly level: Level;
  }): Promise<{ readonly kind: "set" | "not-newer" } | Withheld>;
};
