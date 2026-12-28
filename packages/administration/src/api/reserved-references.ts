import type { NotConfigured } from "./types.ts";

export type ReservedReferences = {
  /** Every reference the Configuration cites, once, in alphabetical order. None may reach an activity. */
  current(): Promise<
    { readonly kind: "configured"; readonly references: readonly string[] } | NotConfigured
  >;
};
