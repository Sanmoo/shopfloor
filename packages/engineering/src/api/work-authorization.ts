export type WorkAuthorization = {
  /**
   * Asked right before each effect that a run asked for. Answers from what is recorded, and an answer never holds for another question.
   * `no` also when that run is not the current one of the Work any more. `reason` is a fixed text of the implementer: no text of a ticket, an agent or a command.
   */
  forRunEffect(request: {
    readonly unit: string;
    readonly run: string;
  }): Promise<
    | { readonly kind: "yes" }
    | { readonly kind: "no"; readonly reason: string }
    | { readonly kind: "inconclusive" }
  >;
};
