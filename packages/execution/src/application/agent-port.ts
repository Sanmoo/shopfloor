import type { Fact, Value } from "../api/types.ts";
import type { Field, Profile } from "../domain/process.ts";

export type AgentProcesses = {
  /** Creates the process of an invocation already recorded. Synchronous until the process exists: nothing may run between the caller's last check and it. */
  create(order: AgentOrder, host: AgentHost): AgentProcess;
  /** Reads the machine directly. `gone`: nothing the invocation started exists. `unknown` is not `gone`. */
  read(invocation: string, identity: ProcessIdentity | null): Promise<"gone" | "alive" | "unknown">;
  /** Kills everything of that invocation. Says nothing about the result: read again. */
  kill(invocation: string, identity: ProcessIdentity | null): Promise<void>;
};
export type ProcessIdentity = {
  readonly boot: string;
  readonly processes: readonly { readonly pid: number; readonly startedAt: string }[];
};
export type AgentProcess = {
  /** Resolves when it can take a turn. */
  readonly ready: Promise<
    | { readonly kind: "ready"; readonly identity: ProcessIdentity }
    | { readonly kind: "not-started"; readonly reason: string }
  >;
  /** One turn, the first or another one. */
  turn(message: TurnMessage): Promise<TurnEnd>;
  /** Asks the Harness to stop, subagents included. Proves nothing. */
  askToStop(): void;
};
export type TurnMessage =
  | { readonly kind: "begin"; readonly prompt: string; readonly context: InvocationContext }
  | { readonly kind: "correct"; readonly text: string };
export type FailureCategory = "transient" | "quota" | "credits" | "request" | "unknown";
/** `resetsAt`: only in `quota`, when the provider says it. */
export type ProviderFailure = {
  readonly category: FailureCategory;
  readonly text: string;
  readonly resetsAt: string | null;
};
export type TurnEnd =
  | { readonly kind: "delivered"; readonly output: Value }
  | { readonly kind: "nothing-delivered" }
  | ({ readonly kind: "provider-failed" } & ProviderFailure)
  | { readonly kind: "stopped" }
  | { readonly kind: "lost"; readonly text: string };

/** Paths of `views[].at`, `skills`, `workingDirectory` and `toolOutputs` are of the sandbox; the others, of the machine, and the adapter changes them for the ones inside. */
export type AgentOrder = {
  readonly invocation: string;
  readonly run: string;
  readonly agent: AgentSetup;
  readonly profile: OfferedProfile; // the one at the current position of the queue
  readonly delegates: readonly (AgentSetup & {
    readonly description: string;
    readonly queue: readonly OfferedProfile[];
  })[];
  readonly result: Readonly<Record<string, Field>>; // `Field` of domain/: becomes the parameters of deliverResult
  readonly hasPullRequest: boolean; // for the descriptions of the fields
  readonly retries: number; // harness-settings.piRetries
  readonly views: readonly { readonly from: string; readonly at: string }[]; // folders shown read-only, each at the path it has in the sandbox
  readonly workingDirectory: string;
  readonly toolOutputs: string; // where Pi keeps a long output; the agent may read it there
  readonly session: { readonly file: string } | null; // a copy the process may write. null: a new session
};
export type AgentSetup = {
  readonly name: string;
  readonly systemPrompt: string | null; // the text
  readonly tools: readonly ToolName[];
  readonly skills: readonly string[]; // folders with one skill in each subfolder. On equal names the first one wins
  readonly mcp: readonly {
    readonly name: string;
    readonly url: string;
    readonly token: string | null; // a path
    readonly tools: readonly string[];
  }[];
};
export type ToolName = "read" | "bash" | "edit" | "write" | "readTracker" | "requestPreservation";
/** `credential`: path of the login folder. `unavailable`: refused when the access was asked. */
export type OfferedProfile = {
  readonly profile: Profile;
  readonly credential: string | null;
  readonly unavailable: { readonly advances: boolean; readonly fact: Fact } | null;
};
export type InvocationContext = {
  /** `first`: the session does not know this task yet. `resumed`: it does, and an earlier process of the same occurrence stopped. */
  readonly kind: "first" | "resumed";
  readonly code: readonly {
    readonly repository: string;
    readonly path: string;
    readonly commit: string;
  }[];
  readonly inputs: string; // path in the sandbox
  readonly recovery: readonly Fact[];
  readonly unanswered: readonly { readonly tool: string }[]; // without the delegations
  readonly interrupted: readonly { readonly agent: string }[]; // delegations that stopped with the earlier process
  readonly returned: string | null; // a return not attended yet, with the text of the `correct` turn
};
/** What the process asks. The Controller decides: the process only asks. */
export type AgentHost = {
  /** Before any tool acts, also from a script or a subagent. `refused`: it does not run, and `text` goes to the model. */
  beginCall(call: {
    readonly tool: string;
    readonly delegation: string | null;
    readonly inScript: boolean;
  }): Promise<{ readonly kind: "begun"; readonly call: string } | Refused>;
  endCall(call: string): Promise<void>;
  /** The next four belong to a call begun and not ended. `seconds` null: 120. */
  run(request: {
    readonly call: string;
    readonly command: string;
    readonly seconds: number | null;
  }): Promise<
    | {
        readonly kind: "finished";
        readonly exitCode: number;
        readonly output: Uint8Array;
        readonly dropped: number;
      }
    | {
        readonly kind: "timed-out";
        readonly seconds: number;
        readonly output: Uint8Array;
        readonly dropped: number;
      }
    | { readonly kind: "interrupted"; readonly output: Uint8Array; readonly dropped: number }
    | Failed
  >;
  readFile(request: {
    readonly call: string;
    readonly path: string;
  }): Promise<
    { readonly kind: "read"; readonly content: Uint8Array } | { readonly kind: "missing" } | Failed
  >;
  writeFile(request: {
    readonly call: string;
    readonly path: string;
    readonly content: Uint8Array;
  }): Promise<{ readonly kind: "written" } | Failed>;
  factoryTool(request: {
    readonly call: string;
    readonly tool: "readTracker" | "requestPreservation";
    readonly input: Value;
  }): Promise<{ readonly kind: "answered"; readonly text: string } | Failed>;
  /** The harness gave up this call. The command is interrupted, and its `run` answers `interrupted`. */
  cancelCall(call: string): Promise<void>;
  counted(
    messages: readonly (CountedMessage & { readonly delegation: string | null })[],
  ): Promise<void>;
  /** Answers when there is a free place under the ceiling. */
  beginDelegation(request: {
    readonly agent: string;
  }): Promise<{ readonly kind: "begun"; readonly delegation: string } | Refused>;
  /** `failure` null: the first profile. `index`: position in the queue of that agent. Without an answer when the invocation has to end because of the quota. `text`: why no profile could run. After a failure, the process gives the text of its category instead. */
  nextProfile(request: {
    readonly delegation: string;
    readonly failure: ProviderFailure | null;
  }): Promise<
    | { readonly kind: "use"; readonly index: number }
    | { readonly kind: "over"; readonly text: string }
  >;
  endDelegation(end: {
    readonly delegation: string;
    readonly outcome: "completed" | "failed" | "interrupted";
  }): Promise<void>;
};
export type Refused = { readonly kind: "refused"; readonly text: string };
export type Failed = { readonly kind: "failed"; readonly text: string }; // a tool error, ready for the model
export type AgentSessions = {
  /** What a process left in its folder, after it is gone: one for the activity (`delegation` null) and one per delegation. */
  left(
    invocation: string,
  ): Promise<readonly { readonly delegation: string | null; readonly path: string }[]>;
  /** Every message with a cost or tokens, in order. */
  messages(
    path: string,
  ): Promise<
    | { readonly kind: "read"; readonly messages: readonly CountedMessage[] }
    | { readonly kind: "unreadable" }
  >;
};
/** `session` and `id` identify the message for good, also in a copy of the session. `costMicroUsd` null: unknown. `delivers`: it brings the result. */
export type CountedMessage = {
  readonly session: string;
  readonly id: string;
  readonly costMicroUsd: number | null;
  readonly delivers: boolean;
};

/** The catalog that comes inside Pi. */
export type ModelCatalog = {
  /** null: this Release does not know it. */
  find(request: { readonly provider: string; readonly model: string }): CatalogModel | null;
  /** Has a table of signals in this Release. */
  supports(provider: string): boolean;
};
export type CatalogModel = {
  readonly provider: string;
  readonly id: string;
  readonly reasoning: readonly string[];
  readonly priced: boolean;
};
