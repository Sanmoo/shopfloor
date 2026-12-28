import type { NotConfigured } from "./types.ts";

export type HarnessSettings = {
  /** `piRetries`: new requests of the Pi in each episode, from 0 to 10. `simultaneousDelegations`: in each invocation, from 1 to 16. */
  current(): Promise<
    | {
        readonly kind: "configured";
        readonly piRetries: number;
        readonly simultaneousDelegations: number;
      }
    | NotConfigured
  >;
};
