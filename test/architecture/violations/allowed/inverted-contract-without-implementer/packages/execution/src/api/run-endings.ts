export type RunEndings = {
  /** `recorded` is the confirmation: the same ending does not come again. */
  record(input: { readonly run: string }): Promise<{ readonly kind: "recorded" }>;
};
