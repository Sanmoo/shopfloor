export type Profile = {
  readonly name: string;
  readonly harness: "pi";
  readonly provider: string;
  readonly model: string;
  readonly reasoning: string;
  readonly credential: string;
};

export type Field = FieldType & {
  readonly presence: "required" | "optional" | "noPullRequest" | "noNewVersion";
};
export type FieldType =
  | { readonly type: "text"; readonly maxLength: number }
  | { readonly type: "alerts" };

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
  readonly prompt: string;
  readonly sandbox: "heavy";
  readonly modifiesChange: boolean;
  readonly limits: {
    readonly attempts: number;
    readonly minutes: number;
    readonly costMicroUsd: number;
  };
  readonly result: Readonly<Record<string, Field>>;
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

/** Where a step is in the text of the process: `0`, `1/c0/0`, `1/otherwise/0`. The name of a step never identifies it. */
export type Position = string;
/** `case`: the index of the one that was chosen. */
export type Decision = { readonly position: Position; readonly case: number | "otherwise" };
/** `change`: what the inspection found. null: the activity has no change to inspect. */
export type AcceptedResult = { readonly change: { readonly exists: boolean } | null };
