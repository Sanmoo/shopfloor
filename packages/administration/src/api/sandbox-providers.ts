import type { NotConfigured } from "./types.ts";

export type LizardProvider = {
  readonly name: string;
  readonly type: "lizard";
  readonly capacity: number;
  /** A reserved reference: the file with the key of the provider. */
  readonly key: string;
  readonly project: string;
  readonly region: string;
  readonly size: "small" | "medium" | "large" | "big";
};
/** A union by `type`. In 0.1 there is only one. */
export type SandboxProvider = LizardProvider;
export type SandboxProviders = {
  /** In the order of the file, also the ones with capacity zero. The optional fields come with the default. */
  current(): Promise<
    { readonly kind: "configured"; readonly providers: readonly SandboxProvider[] } | NotConfigured
  >;
};
