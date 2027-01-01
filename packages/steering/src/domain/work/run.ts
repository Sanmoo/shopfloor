import type { Fact } from "../ticket/observation.ts";

export type Spent = {
  readonly seconds: number;
  readonly costMicroUsd: number;
  readonly unknownMessages: number;
};
/** Why a run stops, as Execution says it. One more there does not compile without one more here. */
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
/** What may be lost with a sandbox. `text`, in `atRisk`: a commit, ready to be shown. `dataMissing`: there may be more. */
export type Risk = {
  readonly cause: Fact;
  /** A commit. null: nothing was saved yet. */
  readonly safePoint: string | null;
  readonly atRisk: readonly { readonly text: string }[];
  readonly dataMissing: boolean;
};
type StopDetails =
  /** The construction of the image failed. `minutes`: it did not finish in them. */
  | { readonly kind: "build"; readonly output: string | null; readonly minutes: number | null }
  /** The image lacks what the Factory needs. */
  | {
      readonly kind: "contract";
      readonly items: readonly {
        readonly id: string;
        readonly state: "missing" | "outdated" | "failed";
        readonly found: string | null;
        readonly required: string;
      }[];
    }
  | { readonly kind: "resource"; readonly type: "model" | "mcp-server"; readonly name: string }
  /** `episode`: null when nobody can accept the loss. */
  | { readonly kind: "risk"; readonly risk: Risk & { readonly episode: string | null } }
  | {
      readonly kind: "native";
      readonly operation: "publish";
      /** What GitHub wrote, as it came, or the name that is already taken there. */
      readonly details:
        | { readonly kind: "message"; readonly message: string }
        | { readonly kind: "reference"; readonly reference: string }
        | null;
    }
  | {
      readonly kind: "operation";
      readonly operation: "run-activity" | "accept-result" | "native-activity";
      readonly times: number;
    };
export type StopCause = {
  readonly code: StopCode;
  readonly fact: Fact;
  readonly acts: readonly string[];
  readonly attempts: { readonly used: number } | null;
  readonly spent: Spent | null;
  readonly limits: {
    readonly minutes: number | null;
    readonly costMicroUsd: number | null;
  } | null;
  readonly profiles: readonly { readonly model: string; readonly reason: Fact }[];
  readonly details: StopDetails | null;
};
/** What Execution says of a stop. What is not read here is kept too, as it came. */
export type Stop = {
  readonly stop: string;
  /** The activity. null: the whole run. */
  readonly step: string | null;
  readonly causes: readonly StopCause[];
};
/** Of a run that goes on, as Execution said the last time that somebody asked. */
export type Seen = {
  readonly spent: Spent;
  /** `waits-checks`: for the answer of a publication, and for nothing else. `stopped`: only a stop is left. `goes-on`: nothing holds it, and the next step is to begin. */
  readonly doing: "in-progress" | "waits-quota" | "waits-checks" | "stopped" | "goes-on";
  /** Only in `waits-quota`: when Execution tries again. */
  readonly until: string | null;
};
/** What Execution needs to begin a run. */
export type RunRequest = {
  readonly run: string;
  readonly unit: string;
  readonly definition: string;
  readonly process: string;
  readonly targets: readonly { readonly repository: string; readonly name: string }[];
  readonly reserve: { readonly minutes: number; readonly costMicroUsd: number };
  readonly allowedDestinations: readonly (readonly string[])[];
  readonly allocation: string;
  readonly files: readonly { readonly path: string; readonly text: string }[];
};
/** What the process wants the team to see: the agent wrote it, and here it is as it came. */
export type ShownItem =
  | { readonly kind: "text"; readonly title: string; readonly text: string }
  | { readonly kind: "alerts"; readonly alerts: readonly string[] };
export type RunEnd = {
  readonly outcome: "complete" | "needsIntervention";
  readonly show: readonly ShownItem[];
};
/** What could not be saved, in the sandbox that stays because of it. `episode`: null when Engineering still has to open one. */
export type Retained = {
  readonly allocation: string;
  readonly episode: string | null;
  readonly cause: Fact;
};
export type Over = { readonly outcome: "concluded" | "ended"; readonly spent: Spent };

/** One that was asked for. It stays after the run is over: its last events may still come, and each of them may come again. */
export type KnownRun = {
  readonly run: string;
  /** The number of its last event. Each run has its own numbers. */
  readonly heard: number;
  /** The one that it uses, or that keeps what could not be saved. */
  readonly allocation: string | null;
  /** The environment that it asks for. */
  readonly need: string | null;
  /** `act`: with which the Factory asked by itself to check again. Once for each stop, also if its causes change. */
  readonly stops: readonly { readonly stop: Stop; readonly act: string | null }[];
  /** null: it goes on. Execution may answer that it is over before its last event comes. */
  readonly over: Over | null;
  /** What only the last event says. null: it did not come yet. `end`: null when the run did not conclude. */
  readonly ending: { readonly end: RunEnd | null; readonly retained: Retained | null } | null;
};
