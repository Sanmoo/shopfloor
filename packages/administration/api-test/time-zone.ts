import { contractTests } from "@factory/shared/contract-tests";
import { assert } from "vitest";
import type { TimeZone } from "../src/api/time-zone.ts";

type Written = { readonly timeZone?: string };
type Configured = Extract<Awaited<ReturnType<TimeZone["current"]>>, { kind: "configured" }>;

export type TimeZoneSetup = {
  /** Again over the same records, as after a restart. */
  open: () => Promise<TimeZone>;
  /** The team applies a Configuration with this time zone, or without the key. */
  apply: (written: Written) => Promise<void>;
  /** The same, but the file has a problem somewhere else. */
  applyRefused: (written: Written) => Promise<void>;
};

export const timeZoneContractTests = contractTests<TimeZone, TimeZoneSetup>(
  "time-zone",
  "provided",
  {
    current: {
      configured: {
        "a new revision holds in the next read, and a refused one does not": async (setup) => {
          const timeZone = await setup.open();
          await setup.apply({ timeZone: "-03:00" });
          assert.deepEqual(await timeZone.current(), { kind: "configured", timeZone: "-03:00" });
          await setup.apply({ timeZone: "America/Sao_Paulo" });
          await setup.applyRefused({ timeZone: "-03:00" });
          const answer = await timeZone.current();
          assert.deepEqual(answer, { kind: "configured", timeZone: "America/Sao_Paulo" });
          return answer;
        },
        "the same after a restart": async ({ open, apply }) => {
          await apply({ timeZone: "-03:00" });
          const answer = await (await open()).current();
          assert.deepEqual(answer, { kind: "configured", timeZone: "-03:00" });
          return answer;
        },
        "the default, without the key": async ({ open, apply }) => {
          await apply({});
          const answer = await (await open()).current();
          assert.deepEqual(answer, { kind: "configured", timeZone: "UTC" });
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
export function timeZoneStandIn(): TimeZone & { values: Omit<Configured, "kind"> | null } {
  return {
    values: null,
    async current() {
      return this.values ? { kind: "configured", ...this.values } : { kind: "not-configured" };
    },
  };
}
