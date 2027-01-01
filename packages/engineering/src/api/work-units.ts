export type WorkUnits = {
  /**
   * Registers a Work before its first run and fixes the name of its branch for good. Reads the target from the bound version, never from the
   * provider. The same content again gives the same answer; other content, `conflict`. `ticketSlug` and `unit` have only `[A-Za-z0-9-]`, and
   * `unit`, at least 8 characters. `footer`: the reference to the ticket, which comes before the text of the agent in the description of the
   * pull request. `name-taken`: another unit of the repository has that branch name. `definition-unreadable`: nothing was recorded; ask again when the kept copy is repaired.
   */
  register(request: {
    readonly unit: string;
    readonly definition: string;
    readonly target: string;
    readonly ticketSlug: string;
    readonly footer: string;
  }): Promise<
    | { readonly kind: "registered"; readonly branch: string }
    | { readonly kind: "conflict" }
    | { readonly kind: "name-taken" }
    | { readonly kind: "definition-unreadable" }
    | { readonly kind: "invalid"; readonly reason: string }
  >;
  /** From this answer on, no preparation is accepted and no new effect starts. Preserving and reconciling go on. Repeating keeps the first instant. */
  end(request: {
    readonly unit: string;
    readonly endedAt: string;
  }): Promise<{ readonly kind: "recorded" }>;
};
