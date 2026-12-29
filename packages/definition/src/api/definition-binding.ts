import type { DefinitionVersion } from "./types.ts";

/** `commit`: the 40 digits, for the line that repairs the copy. */
export type Applied = { readonly version: DefinitionVersion; readonly commit: string };
export type DefinitionBinding = {
  /**
   * Runs `work` while no other version can be applied and no other binding can be written. Write the binding inside `work`, in one
   * transaction, only if `applied.version` is the version the entry was evaluated with; if not, leave and evaluate again.
   * Inside `work`: own transactions and local reads only. `nothing-applied`, also when the kept copy is damaged: `work` did not run.
   */
  whileApplied<T>(
    work: (applied: Applied) => Promise<T>,
  ): Promise<{ readonly kind: "done"; readonly result: T } | { readonly kind: "nothing-applied" }>;
};
