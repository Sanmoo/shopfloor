export type SlotAnswer = { readonly kind: "granted" } | { readonly kind: "full" };

export type Slots = {
  request(input: { readonly work: string }): Promise<SlotAnswer>;
  readonly count: () => number;
};
