/** `unit`: the opaque reference of the unit. The other types come with their stages. */
export type Owner = { readonly type: "work"; readonly unit: string };
/** `id`: '<epoch>-<UUID>', made by the CLI. `author`: the user of the operating system that ran it. */
export type Command = { readonly id: string; readonly author: string };
/** `conflict`: the identity was used by another act. `stale-epoch`: it is of an Epoch before the current one. In both, nothing changed. */
export type NotApplied = { readonly kind: "conflict" } | { readonly kind: "stale-epoch" };
/** `text` is fixed, in Portuguese, ready to be shown, without text of third parties. */
export type Reason = { readonly code: ReasonCode; readonly text: string };
export type ReasonCode =
  | "no-slot"
  | "withheld"
  | "not-configured"
  | "use-open"
  | "preservation-open"
  | "creation-uncertain"
  | "cessation-unconfirmed"
  | "constructing"
  | "verifying"
  | "creating"
  | "previous-not-ceased"
  | "provider-silent"
  | "provider-limit"
  | "key-missing"
  | "other-account"
  | "key-refused"
  | "provider-failure"
  | "not-operable"
  | "recovered"
  | "step-lost"
  | "vanished"
  | "invalid-request"
  | "not-usable";
/** The sandbox did not answer. It may or may not have done what was asked. */
export type Unreachable = { readonly kind: "unreachable" };
/** Nothing was done, and asking again gives the same until the situation changes. */
export type Refused = { readonly kind: "refused"; readonly reason: Reason };
/** One preparation of one image: `preparation` is its number, from 1. */
export type ImagePreparation = { readonly image: string; readonly preparation: number };
/** `content` null: the entry is not a regular file (link, submodule). */
export type DeclarationFile = {
  readonly path: string;
  readonly content: Uint8Array | null;
  readonly executable: boolean;
};
/** `path`: empty in `too-many-files` and in `too-large`, which are of the whole Declaration. */
export type DeclarationProblem = {
  readonly path: string;
  readonly code:
    | "not-a-file"
    | "bad-path"
    | "reserved-name"
    | "no-dockerfile"
    | "too-many-files"
    | "too-large";
  readonly text: string;
};
/** `output` and `detail` are text of third parties: at most 16 KiB, the end of it. */
export type Refusal =
  | {
      readonly type: "construction-failed";
      readonly output: string;
      /** It did not finish in them. */
      readonly minutes: number | null;
    }
  | { readonly type: "contract-unmet"; readonly items: readonly ContractItem[] };
export type ContractItem = {
  readonly id: string;
  readonly state: "met" | "missing" | "outdated" | "failed";
  readonly found: string | null;
  readonly required: string;
  readonly detail: string | null;
};
