export type SlotAnswer = { readonly kind: "granted" } | { readonly kind: "full" };

export type Slots = {
  /** `granted` takes one slot. `full` takes none. */
  request(input: { readonly work: string }): Promise<SlotAnswer>;
};
