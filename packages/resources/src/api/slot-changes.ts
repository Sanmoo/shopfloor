export type SlotChanges = {
  /** A slot may be free, or an allocation ended. Only a hint: nothing is granted or kept. Losing it costs nothing but time. */
  changed(): Promise<{ readonly kind: "noted" }>;
};
