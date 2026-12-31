import type { Final, Level, Withheld } from "./types.ts";

export type RunControl = {
  /**
   * Absolute value. `version` grows with each change the requester makes. Also for a run not started yet: it is kept and holds when the
   * start arrives. From the answer on, `interrupted` and `ended` let nothing start and no result be accepted; the agents stop right after.
   * `ended` never goes back: any later version gets `not-newer`. A stricter level is taken also while the Installation stops. Once the run is over,
   * every version gets `final`, the last one too.
   */
  setLevel(request: {
    readonly run: string;
    readonly version: number;
    readonly level: Level;
  }): Promise<{ readonly kind: "set" | "not-newer" } | Final | Withheld>;
  /**
   * `need`: from environmentNeeded. `taken`: the allocation is of the run until environmentReleased. The same need with the same allocation
   * always answers `taken`, also after a crash or after it was released. `not-needed`: end the allocation. That need gets nothing any more:
   * the run says it again, with another one, when it needs to.
   */
  provideEnvironment(request: {
    readonly run: string;
    readonly need: string;
    readonly allocation: string;
  }): Promise<{ readonly kind: "taken" | "not-needed" } | Withheld>;
  /**
   * Forgets, for every run, the quota of the models that hold this one: it tries now. `not-waiting`: no occurrence of it waits for quota.
   * Has no identity: repeating only tries again.
   */
  retryQuota(request: {
    readonly run: string;
  }): Promise<{ readonly kind: "accepted" | "not-waiting" } | Final | Withheld>;
};
