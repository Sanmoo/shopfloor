export type UnitReference = {
  /** From what the team writes to the identity of the unit. `ticket`: the reference or the URL. `cycle`: the number of the Work, as in
   *  `w2`; null for the open one or, without one, the last. `unreadable`: the record of the ticket is damaged. `unavailable`: Steering
   *  did not answer. */
  work(request: { readonly ticket: string; readonly cycle: number | null }): Promise<
    | { readonly kind: "found"; readonly unit: string }
    | {
        readonly kind:
          | "unknown-ticket"
          | "unknown-cycle"
          | "no-work"
          | "unreadable"
          | "unavailable";
      }
  >;
};
