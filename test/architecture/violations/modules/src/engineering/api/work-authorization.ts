export type WorkAuthorization = {
  /** Who implements it says whether the work may still publish. */
  check(input: { readonly work: string }): Promise<{ readonly kind: "authorized" }>;
};
