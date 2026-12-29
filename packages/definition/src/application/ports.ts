import type { NotRead } from "../domain/diagnostic.ts";
import type { ListedFile } from "../domain/files.ts";

/** `source`: as in the Configuration. `startedAt`: by the `elapsed` of the clock, when the act went to the source. `git` has
 *  60 s from then on, in all the calls of the act together. */
export type Search = { readonly source: string; readonly startedAt: number };

export type ListedCommit = {
  /** Only what is of the Definition. */
  readonly files: readonly ListedFile[];
  /** The bytes of every file of the list, by the path. Only of a list that was accepted. */
  readonly read: () => Promise<
    { readonly kind: "read"; readonly files: ReadonlyMap<string, Uint8Array> } | NotRead
  >;
};

/** The repository of the Definition. Slow: never with a mutex in hand. */
export type DefinitionSource = {
  /** The commit at the tip of the branch. */
  tip(
    search: Search & { readonly branch: string },
  ): Promise<{ readonly kind: "read"; readonly commit: string } | NotRead>;
  /** Fetches the commit, of 40 digits, and lists it to `work`. What was fetched is gone when `work` ends, however it ends. */
  withCommit<T>(
    search: Search & { readonly commit: string },
    work: (listed: ListedCommit) => Promise<T>,
  ): Promise<T | NotRead>;
};
