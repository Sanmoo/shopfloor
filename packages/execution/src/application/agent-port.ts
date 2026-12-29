export type FailureCategory = "transient" | "quota" | "credits" | "request" | "unknown";
/** `resetsAt`: only in `quota`, when the provider says it. */
export type ProviderFailure = {
  readonly category: FailureCategory;
  readonly text: string;
  readonly resetsAt: string | null;
};

export type AgentSessions = {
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
