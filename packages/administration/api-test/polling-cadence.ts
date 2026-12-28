import { contractTests } from "@factory/shared/contract-tests";
import { assert } from "vitest";
import type { PollingCadence } from "../src/api/polling-cadence.ts";

type Written = { readonly seconds?: number };
type Configured = Extract<Awaited<ReturnType<PollingCadence["current"]>>, { kind: "configured" }>;

export type PollingCadenceSetup = {
  /** Again over the same records, as after a restart. */
  open: () => Promise<PollingCadence>;
  /** The team applies a Configuration with this cadence, or without the key. */
  apply: (written: Written) => Promise<void>;
  /** The same, but the file has a problem somewhere else. */
  applyRefused: (written: Written) => Promise<void>;
};

export const pollingCadenceContractTests = contractTests<PollingCadence, PollingCadenceSetup>(
  "polling-cadence",
  "provided",
  {
    current: {
      configured: {
        "a new revision holds in the next read, and a refused one does not": async (setup) => {
          const pollingCadence = await setup.open();
          await setup.apply({ seconds: 120 });
          assert.deepEqual(await pollingCadence.current(), { kind: "configured", seconds: 120 });
          await setup.apply({ seconds: 900 });
          await setup.applyRefused({ seconds: 120 });
          const answer = await pollingCadence.current();
          assert.deepEqual(answer, { kind: "configured", seconds: 900 });
          return answer;
        },
        "the same after a restart": async ({ open, apply }) => {
          await apply({ seconds: 120 });
          const answer = await (await open()).current();
          assert.deepEqual(answer, { kind: "configured", seconds: 120 });
          return answer;
        },
        "the default, without the key": async ({ open, apply }) => {
          await apply({});
          const answer = await (await open()).current();
          assert.deepEqual(answer, { kind: "configured", seconds: 60 });
          return answer;
        },
      },
      "not-configured": {
        "a new Installation": async ({ open }) => await (await open()).current(),
      },
    },
  },
);

/** `values`: what holds from now on. null: no Configuration. */
export function pollingCadenceStandIn(): PollingCadence & {
  values: Omit<Configured, "kind"> | null;
} {
  return {
    values: null,
    async current() {
      return this.values ? { kind: "configured", ...this.values } : { kind: "not-configured" };
    },
  };
}
