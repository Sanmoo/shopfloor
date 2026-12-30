import { contractTests } from "@factory/shared/contract-tests";
import { assert } from "vitest";
import type { RunUnits } from "../src/api/run-units.ts";

export type RunUnitsSetup = {
  /** Again over the same records, as after a restart. */
  open: () => Promise<RunUnits>;
  /** The Installation begins to stop. */
  stop: () => Promise<void>;
  /** When the unit ended. */
  endOf: (unit: string) => Promise<string | undefined>;
};

const unit = "u1";
const endedAt = "2026-12-24T10:00:00.000Z";

export const runUnitsContractTests = contractTests<RunUnits, RunUnitsSetup>(
  "run-units",
  "provided",
  {
    end: {
      recorded: {
        "a unit that never started a run, also in a stop": async ({ open, stop, endOf }) => {
          const units = await open();
          await stop();
          const answer = await units.end({ unit, endedAt });
          assert.equal(await endOf(unit), endedAt);
          assert.isUndefined(await endOf("u2"));
          return answer;
        },
        "again with another instant, also after a restart: the first one stays": async (setup) => {
          const units = await setup.open();
          await units.end({ unit, endedAt });
          await units.end({ unit, endedAt: "2026-12-24T09:00:00.000Z" });
          const again = await setup.open();
          const answer = await again.end({ unit, endedAt: "2026-12-24T11:00:00.000Z" });
          assert.equal(await setup.endOf(unit), endedAt);
          return answer;
        },
      },
    },
  },
);

/** `ended`: when each unit ended. */
export function runUnitsStandIn(): RunUnits & { readonly ended: Map<string, string> } {
  return {
    ended: new Map(),
    async end({ unit, endedAt }) {
      if (!this.ended.has(unit)) this.ended.set(unit, endedAt);
      return { kind: "recorded" };
    },
  };
}
