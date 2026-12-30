/** `unit`: the opaque reference of the unit. The other types come with their stages. */
export type Owner = { readonly type: "work"; readonly unit: string };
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
  | "vanished"
  | "invalid-request";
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
export type ContractItem = {
  readonly id: string;
  readonly state: "met" | "missing" | "outdated" | "failed";
  readonly found: string | null;
  readonly required: string;
  readonly detail: string | null;
};
