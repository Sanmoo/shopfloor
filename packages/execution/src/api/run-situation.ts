import type { Fact, Position, Spent, Stop } from "./types.ts";

export type RunSituation = {
  /** What the requester needs to decide. `unknown-run`: never started here. `unreadable`: the record is damaged; decide nothing with it. */
  read(request: {
    readonly run: string;
  }): Promise<
    { readonly kind: "unknown-run" | "unreadable" } | ({ readonly kind: "known" } & KnownRun)
  >;
};
/** `open` also when the process reached an end and the sandbox is still being left. `ending`: the level is `ended`, and something still runs or is still to be saved. */
export type RunState = "open" | "ending" | "concluded" | "ended";
/**
 * `in-progress`: its agent is there, also while it is being stopped, or its attempt is open and nothing holds it. `stopped`: by one of `stops`, also
 * when it waits too. `superseded`: it got no result, and never will.
 */
export type OccurrenceState = "due" | "in-progress" | "waiting" | "stopped" | "done" | "superseded";
export type KnownRun = {
  readonly state: RunState;
  readonly spent: Spent;
  readonly occurrences: readonly {
    readonly position: Position;
    readonly step: string;
    readonly state: OccurrenceState;
    /** Since when it is in that state. When only the Installation stops or comes back, the state may change, and this does not. */
    readonly since: string;
    /** Why it does not go on, when no stop says it. One that waits always has it. `until`: only in `model-quota`, when it tries again. */
    readonly delay: {
      readonly reason: Fact;
      readonly since: string;
      readonly until: string | null;
    } | null;
  }[];
  /** The ones that are open. A run that is over has none. */
  readonly stops: readonly Stop[];
  /** `answer`: the `kind` of the last answer of the activity. Without one, it is not here. */
  readonly native: readonly { readonly operation: "publish"; readonly answer: string }[];
};
