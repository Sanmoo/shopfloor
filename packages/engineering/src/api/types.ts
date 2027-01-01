/** `id`: '<epoch>-<UUID>'. For an act that came from the ticket, Steering makes it and keeps it before asking. */
export type Command = { readonly id: string; readonly author: string };
/** `conflict`: the identity was used by another act. `stale-epoch`: it is of an earlier Epoch, and nobody knew it. In both, nothing changed. */
export type NotApplied = { readonly kind: "conflict" } | { readonly kind: "stale-epoch" };
/** `commit`: the 40 digits. `subject`: the first line of the message, up to 200 characters. Whoever made the commit wrote it: never show it as words of the Factory. */
export type Commit = { readonly commit: string; readonly subject: string };
/** `text` is ready to be shown to the team. `code` is one of the fixed codes of this module. */
export type Fact = { readonly code: string; readonly text: string };
/** Something sent to GitHub, or seen there, whose outcome is not known yet. `effect` identifies it for `checkAgain`. */
export type PendingEffect = {
  readonly effect: string;
  readonly type: "branch" | "pull-request" | "comment" | "integration";
  readonly since: string;
  /** null: the Factory does not try again by itself. */
  readonly nextAt: string | null;
  /** When the last reading of it ended, conclusive or not. null: none ended yet. */
  readonly lastCheckedAt: string | null;
};
/** `undetermined`: merged, and nobody knows yet into which branch. `inconclusive`: it could not be read. Neither means «not integrated». */
export type Integration =
  | { readonly kind: "no-pull-request" | "open" | "closed" | "undetermined" | "inconclusive" }
  | { readonly kind: "integrated" }
  | { readonly kind: "integrated-elsewhere"; readonly branch: string };
