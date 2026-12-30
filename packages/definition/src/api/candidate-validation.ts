import type { DefinitionVersion, Finding, Offer } from "./types.ts";

export type CandidateValidation = {
  /**
   * Says whether the candidate suits the implementer. The candidate is already kept: read it with definition-content. `offer` is what it
   * would offer for models. Only an implementer of live-bindings may look at live uses: the others are asked before the revisions are read.
   * Changes nothing and reserves nothing. Runs outside every mutex, so it may read a provider. What is not known by `deadlineAt` is
   * `inconclusive`, and so is a candidate that cannot be read. Report every finding, not only the first; the code of what could not be
   * read is `not-read`.
   * compatible: only warnings. incompatible: at least one error. inconclusive: no error, at least one finding `inconclusive`.
   */
  validate(request: {
    readonly candidate: DefinitionVersion;
    readonly offer: Offer;
    readonly deadlineAt: string;
  }): Promise<
    | { readonly kind: "compatible"; readonly findings: readonly Finding[] }
    | { readonly kind: "incompatible"; readonly findings: readonly Finding[] }
    | { readonly kind: "inconclusive"; readonly findings: readonly Finding[] }
  >;
};
