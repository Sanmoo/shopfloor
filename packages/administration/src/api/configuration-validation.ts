import type { SandboxProvider } from "./sandbox-providers.ts";
import type { Problem } from "./types.ts";

/** What some validator checks, with the defaults already applied. Each one ignores what is not a rule of its own. */
export type ValidatedConfiguration = {
  readonly references: readonly string[];
  readonly sandboxProviders: readonly SandboxProvider[];
};
export type ConfigurationValidation = {
  /** `apply` calls it with the mutex of the Configuration in hand: only local reads. It reserves nothing, changes nothing, and asking twice answers the same.
   *  `current` null: the first Configuration. An implementer refuses only by a rule about its own living state, never by a preference.
   *  `incompatible`: each problem says who is affected and how to fix it; `path` may be null. */
  validate(request: {
    readonly candidate: ValidatedConfiguration;
    readonly current: ValidatedConfiguration | null;
  }): Promise<
    | { readonly kind: "compatible" }
    | { readonly kind: "incompatible"; readonly problems: readonly Problem[] }
    | { readonly kind: "inconclusive"; readonly reason: string }
  >;
};
