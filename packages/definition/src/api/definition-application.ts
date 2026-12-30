import type { DefinitionVersion, Diagnostic } from "./types.ts";

export type DefinitionApplication = {
  /**
   * Validates a commit of the configured source and shows what it would change. Authorizes nothing. null: the tip of the configured branch.
   * If the kept copy of that version is damaged, repairs it, whatever the answer is: see `repaired`. Safe to repeat.
   */
  check(request: {
    readonly commit: string | null;
  }): Promise<
    | (Checked & { readonly kind: "valid" | "inconclusive" })
    | (Checked & { readonly kind: "refused"; readonly version: DefinitionVersion })
    | NotTried
  >;
  /** The team's confirmation of that commit. The same `command.id` with the same commit gives the recorded answer and tries nothing again. */
  apply(request: { readonly command: Command; readonly commit: string }): Promise<
    | {
        readonly kind: "applied";
        readonly version: DefinitionVersion;
        readonly base: DefinitionVersion | null;
        readonly changes: readonly Change[] | null;
        readonly diagnostics: readonly Diagnostic[];
      }
    | { readonly kind: "restored" | "nothing-to-apply" }
    | {
        readonly kind: "refused";
        readonly version: DefinitionVersion;
        readonly base: DefinitionVersion | null;
        readonly changes: readonly Change[] | null;
        readonly diagnostics: readonly Diagnostic[];
      }
    | {
        readonly kind: "superseded";
        readonly cause: "binding" | "definition" | "configuration";
      }
    | { readonly kind: "inconclusive"; readonly diagnostics: readonly Diagnostic[] }
    | NotTried
    | { readonly kind: "conflict" | "stale-epoch" }
  >;
};
/** As in every module: `id` is `<epoch>-<UUID>`, made by the CLI. */
export type Command = { readonly id: string; readonly author: string };
/** `commit`: all 40 digits, to be shown for the confirmation. `base`: the version applied now. */
export type Checked = {
  readonly commit: string | null;
  readonly base: DefinitionVersion | null;
  /** null: there is nothing to compare with, or the candidate could not be interpreted. Empty: nothing changed. */
  readonly changes: readonly Change[] | null;
  readonly diagnostics: readonly Diagnostic[];
  readonly repaired: boolean;
};
/** Nothing was applied nor recorded. `not-now`: the Installation is stopping. */
export type NotTried = { readonly kind: "incomplete-commit" | "no-configuration" | "not-now" };
/** One for each path that is not the same in the two versions. `before` and `after` are the value as JSON; null for a file, and on the side that does not have the path. */
export type Change = {
  readonly path: string;
  readonly change: "added" | "removed" | "changed";
  readonly before: string | null;
  readonly after: string | null;
  /** The change is also valid for what already runs. */
  readonly reachesRunning: boolean;
};
