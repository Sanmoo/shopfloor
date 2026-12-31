export type ChangeExport = {
  /**
   * Writes `<into>/<unit>.bundle` at once, never by halves. `into`: the absolute path of a folder that exists. Never replaces a file:
   * `file-exists` may be the whole file of an earlier call whose answer was lost. `dependsOn`: the commit of the target that the reader must have.
   * When several refusals hold together, the first of this list wins.
   */
  exportCommits(request: { readonly unit: string; readonly into: string }): Promise<
    /** `unreadable`: the record is damaged, and without it nobody knows where the commits begin. */
    | { readonly kind: "not-a-folder" | "unknown-unit" | "unreadable" | "nothing-kept" }
    /** The records have commits of the unit that are no longer whole in the Installation, and nothing else would be in the file. */
    | { readonly kind: "commits-missing" }
    | { readonly kind: "file-exists" }
    /** `reason`: of the system. A folder that does not let anyone write, or a full disk, for example. */
    | { readonly kind: "not-written"; readonly reason: string }
    | {
        readonly kind: "exported";
        readonly file: string;
        readonly dependsOn: string;
        readonly references: readonly ExportedReference[];
        /** The commits that the records say that are kept, and that are no longer whole in the Installation: they are not in the file. */
        readonly missing: readonly string[];
      }
  >;
};
/**
 * Something that the Installation keeps and `dependsOn` does not have behind it. `name`: the one that it has in the file. `incomplete`: it has a commit
 * made by the Factory to save work, or it is loose. A refused point is `loose`.
 */
export type ExportedReference = {
  readonly name: string;
  readonly commit: string;
  readonly role: "version" | "progress" | "loose";
  readonly incomplete: boolean;
};
