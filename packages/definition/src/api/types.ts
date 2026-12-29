/** `<repository>@<40-digit commit>`. Compare it whole; never take it apart. */
export type DefinitionVersion = `${string}@${string}`;
export type Named<T> = { readonly [name: string]: T };

/** One version, read and with every default resolved. The model queues are not here: see model-queue.ts. */
export type Definition = {
  readonly version: DefinitionVersion;
  readonly mcpServers: Named<McpServer>;
  readonly targets: Named<Target>;
  readonly sources: Named<Source>;
  readonly agents: Named<Agent>;
  readonly processes: Named<Process>;
  /** By the name of the file, without folder and extension: `build` is `prompts/build.md`. */
  readonly prompts: Named<string>;
};

export type McpServer = { readonly url: string; readonly credential: string | null };
export type Target = {
  readonly repository: string;
  readonly base: string;
  readonly implementation: string;
  readonly branchPrefix: string;
  readonly openPullRequestAs: "draft" | "ready";
  readonly environment:
    | { readonly from: "target" }
    | { readonly from: "definition"; readonly name: string };
  /** Names of providers, `mcp:<server>` and `public-web`. This is the only form a destination has here: who compares converts to it. null: nothing is forbidden. */
  readonly allowedDestinations: readonly string[] | null;
  /** Whether a branch the Factory sends may change `.github/workflows/`. Read it from the version applied now, not from the bound one. */
  readonly changesWorkflows: boolean;
};
export type Source = {
  readonly tracker: "github";
  readonly target: string;
  readonly admissionLabel: string;
};
export type Agent = {
  readonly description: string;
  readonly skills: readonly string[];
  readonly tools: readonly Tool[];
  /** Server to the exact names of the tools the agent may call. */
  readonly mcp: Named<readonly string[]>;
  readonly delegates: readonly string[];
  /** A key of `prompts`. null: the text of the Pi itself. */
  readonly systemPrompt: string | null;
};
export type Tool = "read" | "bash" | "edit" | "write" | "readTracker" | "requestPreservation";
export type Profile = {
  readonly name: string;
  readonly harness: "pi";
  readonly provider: string;
  readonly model: string;
  readonly reasoning: string;
  readonly credential: string;
};

/** What a version offers for models: every profile it declares, and the queue of each agent. Only for who validates a candidate. */
export type Offer = {
  readonly profiles: Named<Profile>;
  readonly queues: Named<readonly Profile[]>;
};

export type Process = {
  readonly description: string;
  readonly limits: { readonly minutes: number; readonly costMicroUsd: number };
  readonly entries: { readonly implement: readonly Step[] };
};
export type Step = AgentStep | PublishStep | ChooseStep | EndStep;
export type AgentStep = {
  readonly kind: "agent";
  readonly name: string;
  readonly agent: string;
  /** A key of `prompts`. */
  readonly prompt: string;
  readonly sandbox: "heavy";
  readonly modifiesChange: boolean;
  readonly limits: {
    readonly attempts: number;
    readonly minutes: number;
    readonly costMicroUsd: number;
  };
  readonly result: Named<Field>;
};
export type PublishStep = {
  readonly kind: "publish";
  readonly title: Reference;
  readonly body: Reference;
  readonly show: readonly Shown[];
  readonly limits: { readonly attempts: number };
};
export type ChooseStep = {
  readonly kind: "choose";
  readonly name: string;
  readonly cases: readonly { readonly when: Condition; readonly steps: readonly Step[] }[];
  readonly otherwise: { readonly steps: readonly Step[] };
};
export type EndStep = {
  readonly kind: "end";
  readonly name: string;
  readonly outcome: "complete" | "needsIntervention";
  readonly show: readonly Shown[];
};

export type Reference =
  | { readonly from: "result"; readonly step: string; readonly field: string }
  | { readonly from: "change"; readonly step: string; readonly fact: "exists" };
export type Shown = { readonly title: string | null; readonly value: Reference };
export type Condition = {
  readonly kind: "is";
  readonly value: Reference;
  readonly expected: boolean;
};

export type Field = FieldType & {
  readonly presence: "required" | "optional" | "noPullRequest" | "noNewVersion";
};
export type FieldType =
  | { readonly type: "text"; readonly maxLength: number }
  | { readonly type: "alerts" };

/** `path` follows the paths of the language: `targets.shop.base`, `processes/standard.entries.implement[2].title`. null: it has no place in a file. */
export type Finding = {
  readonly severity: "error" | "warning" | "inconclusive";
  readonly code: DiagnosticCode;
  readonly path: string | null;
  readonly message: string;
  readonly fix: string;
  /** The units it reaches, as `live-bindings` names them. Empty when it does not come from a live use. */
  readonly affected: readonly string[];
};
export type Diagnostic = Finding & {
  readonly file: string | null;
  readonly line: number | null;
  readonly column: number | null;
};
export type DiagnosticCode =
  // refusals of the text and of the Configuration
  | "unsupported-version"
  | "invalid-yaml"
  | "unexpected-file"
  | "definition-too-large"
  | "unknown-field"
  | "missing-field"
  | "invalid-value"
  | "reserved-credential"
  | "duplicate-name"
  | "unknown-reference"
  | "value-not-available"
  | "type-mismatch"
  | "path-without-end"
  | "invalid-delegation"
  | "missing-limit"
  | "too-many-selected"
  | "capability-not-in-release"
  // warnings of the text
  | "unused-component"
  | "edit-without-change"
  | "activity-limit-above-total"
  // what could not be read
  | "not-read"
  // only of who implements candidate-validation
  | "destination-not-allowed"
  | "unsupported-model"
  | "claude-code-missing"
  | "several-subscription-logins"
  | "model-without-price"
  | "target-not-usable"
  | "environment-invalid"
  | "agent-in-use"
  | "live-destination-not-allowed"
  | "live-use-restricted";
