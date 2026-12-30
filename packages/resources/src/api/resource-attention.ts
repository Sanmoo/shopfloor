import type { Owner } from "./types.ts";

export type ResourceAttention = {
  /** What the Factory did not solve alone. From the records of now: nothing is asked of the provider. */
  list(): Promise<{ readonly kind: "read"; readonly issues: readonly Issue[] }>;
};
/** No phrase names the owner. */
export type Issue = {
  readonly code: IssueCode;
  /** Whose resource it is. null: of the Installation. */
  readonly owner: Owner | null;
  readonly message: string;
  readonly action: string;
  /** Since when it is so, and not since when it is listed. The same until it is solved. */
  readonly since: string;
  /** What `resource-acts` receives. */
  readonly target: { readonly type: "resource"; readonly id: string } | null;
};
export type IssueCode =
  | "sandbox-cessation-unconfirmed"
  | "sandbox-creation-uncertain"
  | "sandbox-state-unknown"
  | "sandbox-creation-blocked"
  | "image-construction-blocked";
