import { contractTests } from "@factory/shared/contract-tests";
import { assert } from "vitest";
import type { HarnessSettings } from "../src/api/harness-settings.ts";

type Written = { readonly piRetries?: number; readonly simultaneousDelegations?: number };
type Configured = Extract<Awaited<ReturnType<HarnessSettings["current"]>>, { kind: "configured" }>;

export type HarnessSettingsSetup = {
  /** Again over the same records, as after a restart. */
  open: () => Promise<HarnessSettings>;
  /** The team applies a Configuration with these limits, each one with or without its key. */
  apply: (written: Written) => Promise<void>;
  /** The same, but the file has a problem somewhere else. */
  applyRefused: (written: Written) => Promise<void>;
};

export const harnessSettingsContractTests = contractTests<HarnessSettings, HarnessSettingsSetup>(
  "harness-settings",
  "provided",
  {
    current: {
      configured: {
        "a new revision holds in the next read, and a refused one does not": async (setup) => {
          const harnessSettings = await setup.open();
          await setup.apply({ piRetries: 0, simultaneousDelegations: 1 });
          assert.deepEqual(await harnessSettings.current(), {
            kind: "configured",
            piRetries: 0,
            simultaneousDelegations: 1,
          });
          await setup.apply({ piRetries: 10 });
          await setup.applyRefused({ piRetries: 0, simultaneousDelegations: 1 });
          const answer = await harnessSettings.current();
          assert.deepEqual(answer, {
            kind: "configured",
            piRetries: 10,
            simultaneousDelegations: 4,
          });
          return answer;
        },
        "the same after a restart": async ({ open, apply }) => {
          await apply({ piRetries: 0, simultaneousDelegations: 1 });
          const answer = await (await open()).current();
          assert.deepEqual(answer, {
            kind: "configured",
            piRetries: 0,
            simultaneousDelegations: 1,
          });
          return answer;
        },
        "the defaults, without the keys": async ({ open, apply }) => {
          await apply({});
          const answer = await (await open()).current();
          assert.deepEqual(answer, {
            kind: "configured",
            piRetries: 5,
            simultaneousDelegations: 4,
          });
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
export function harnessSettingsStandIn(): HarnessSettings & {
  values: Omit<Configured, "kind"> | null;
} {
  return {
    values: null,
    async current() {
      return this.values ? { kind: "configured", ...this.values } : { kind: "not-configured" };
    },
  };
}
