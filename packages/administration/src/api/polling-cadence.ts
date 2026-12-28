import type { NotConfigured } from "./types.ts";

export type PollingCadence = {
  /** From the beginning of a cycle to the beginning of the next one: from 60 to 900. */
  current(): Promise<{ readonly kind: "configured"; readonly seconds: number } | NotConfigured>;
};
