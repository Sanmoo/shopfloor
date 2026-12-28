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
