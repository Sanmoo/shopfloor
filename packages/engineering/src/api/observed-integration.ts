export type ObservedIntegration = {
  /** Each function is one event, once per unit, called again until answered, also after a crash. Answer only after recording what follows from it. */
  integrated(fact: IntegratedPullRequest): Promise<{ readonly kind: "recorded" }>;
  integratedElsewhere(
    fact: IntegratedPullRequest & { readonly branch: string },
  ): Promise<{ readonly kind: "recorded" }>;
};
export type IntegratedPullRequest = { readonly unit: string; readonly pullRequest: number };
