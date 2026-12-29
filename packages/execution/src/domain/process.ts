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
