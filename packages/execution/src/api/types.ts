/** A run, a unit and a stop are UUIDs. A run is made by the requester. */

/** Where the occurrence is in the text of the process: `0`, `1/c0/0`, `1/otherwise/0`. The name of a step never identifies it. */
export type Position = string;

/** One attempt of an activity. */
export type ActivityRef = {
  readonly unit: string;
  readonly run: string;
  readonly position: Position;
  readonly attempt: number;
};

/** `text` is ready to be shown. `code` is for a program. */
export type Fact = { readonly code: string; readonly text: string };

/** `unknownMessages` cost an unknown amount: show them next to the money, never as zero. */
export type Spent = {
  readonly seconds: number;
  readonly costMicroUsd: number;
  readonly unknownMessages: number;
};

export type Level = "free" | "suspended" | "interrupted" | "ended";
export type Entry = "implement";

/** The operating condition does not let the act in now. Nothing was recorded: ask again later. */
export type Withheld = { readonly kind: "withheld" };
/** The run is concluded or ended. Nothing changed. */
export type Final = {
  readonly kind: "final";
  readonly outcome: "concluded" | "ended";
  readonly spent: Spent;
};

export type Value =
  | null
  | boolean
  | number
  | string
  | readonly Value[]
  | { readonly [name: string]: Value };

export type Stop = {
  readonly stop: string;
  readonly openedAt: string;
  /** Null: the whole run. */
  readonly position: Position | null;
  readonly step: string | null;
  /** The ones still to resolve. */
  readonly causes: readonly StopCause[];
};
export type StopCause = {
  readonly code: StopCode;
  readonly fact: Fact;
  /** What resolves it. Empty: only ending the run or, in `native-unresolved`, a newer answer of who publishes. */
  readonly acts: readonly StopAct[];
  readonly attempts: { readonly used: number; readonly limit: number } | null;
  readonly spent: Spent | null;
  readonly limits: {
    readonly minutes: number | null;
    readonly costMicroUsd: number | null;
  } | null;
  /** The profiles tried. */
  readonly profiles: readonly { readonly model: string; readonly reason: Fact }[];
  readonly details: StopDetails | null;
};
export type StopCode =
  | "attempts-exhausted"
  | "failed"
  | "output-invalid"
  | "preparation-blocked"
  | "process-unreadable"
  | "queue-exhausted"
  | "access-blocked"
  | "time-exhausted"
  | "cost-exhausted"
  | "reserve-exhausted"
  | "not-preserved"
  | "native-held"
  | "native-refused"
  | "native-unresolved"
  | "internal-failure"
  | "condition-without-value";
export type StopAct =
  | "grantAttempt"
  | "checkAgain"
  | "proceed"
  | "setLimit"
  | "restartQueue"
  | "continueFromSafePoint";
export type StopDetails =
  /** `preparation-blocked`, with the fact `image-refused`: the construction failed. `minutes`: it did not finish in them. */
  | { readonly kind: "build"; readonly output: string | null; readonly minutes: number | null }
  /** The same code and fact: the image was built, and lacks what the Factory needs. */
  | {
      readonly kind: "contract";
      readonly items: readonly {
        readonly id: string;
        readonly state: "missing" | "outdated" | "failed";
        readonly found: string | null;
        readonly required: string;
      }[];
    }
  /** `access-blocked`: what the agent may not use. `name`: of the model, or of the server in the Definition. */
  | {
      readonly kind: "resource";
      readonly type: "model" | "mcp-server";
      readonly name: string;
    }
  /** `not-preserved`. */
  | { readonly kind: "risk"; readonly risk: Risk }
  /** `native-…`, and `attempts-exhausted` of a native activity. */
  | {
      readonly kind: "native";
      readonly operation: "publish";
      readonly details: NativeDetails | null;
    }
  /** `internal-failure`. `times`: how many times in a row it failed. */
  | {
      readonly kind: "operation";
      readonly operation: "run-activity" | "accept-result" | "native-activity";
      readonly times: number;
    };
/** What the agent did, and may be lost with its sandbox. `episode` null: a defect of the Factory kept the progress from being saved, and nobody answered with an episode. */
export type Risk = {
  readonly episode: string | null;
  readonly cause: Fact;
  readonly safePoint: string | null;
  readonly atRisk: readonly Fact[];
  readonly dataMissing: boolean;
};

/** What the team has to see or use apart from the phrase of `fact`. */
export type NativeDetails =
  /** The text of the provider, as it came. */
  | { readonly kind: "message"; readonly message: string }
  /** The name already taken in the repository. */
  | { readonly kind: "reference"; readonly reference: string };

/** A field of the process, already read. */
export type ShownItem =
  | { readonly kind: "text"; readonly title: string; readonly text: string }
  | { readonly kind: "alerts"; readonly alerts: readonly string[] };
export type RunEnd = {
  readonly outcome: "complete" | "needsIntervention";
  readonly show: readonly ShownItem[];
};

/** Why an invocation had to end. */
export type EndCause =
  | "delivered"
  | "output-rejected"
  | "level"
  | "installation"
  | "occurrence-time"
  | "occurrence-cost"
  | "reserve-time"
  | "reserve-cost"
  | "not-preserved"
  | "sandbox-lost"
  | "sandbox-silent"
  | "provider-failed"
  | "delegate-quota"
  | "agent-ended"
  | "not-started"
  | "integrity-lost"
  | "internal-failure"
  | "controller-gone";

export type ToolCall = ActivityRef & { readonly call: string };
/** Answer in at most 5 minutes. The same `call` again gives the same answer. `text` goes to the agent as it is, in English; an error is a tool error, never a failed attempt. */
export type ToolAnswer =
  | { readonly kind: "answered"; readonly text: string }
  | { readonly kind: "tool-error"; readonly text: string };
