export type ChangeAroundActivity = {
  /**
   * Writes the files of one commit of the unit into `into`, an empty folder of the caller, with their links as links and without `.git`.
   * Reads only the Installation. The same request may be repeated on another empty folder. A commit the unit does not have is a defect.
   */
  copyCode(request: {
    readonly unit: string;
    readonly repository: string;
    readonly commit: string;
    readonly into: string;
  }): Promise<{ readonly kind: "copied" } | { readonly kind: "inconclusive" }>;
};
