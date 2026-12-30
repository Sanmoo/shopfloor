import { contractTests } from "@factory/shared/contract-tests";
import { assert } from "vitest";
import type { EngineeringFailures } from "../src/api/engineering-failures.ts";

type Listed = Awaited<ReturnType<EngineeringFailures["list"]>>;

export type EngineeringFailuresSetup = {
  failures: EngineeringFailures;
  /** Registers a unit and damages the record of its Change. Gives back the unit. */
  damageChange: () => Promise<string>;
};

async function listed(
  { failures }: EngineeringFailuresSetup,
  unreadable: Listed["unreadable"],
): Promise<Listed> {
  const answer = await failures.list();
  assert.deepEqual(answer, { kind: "read", failures: [], unreadable });
  return answer;
}

export const engineeringFailuresContractTests = contractTests<
  EngineeringFailures,
  EngineeringFailuresSetup
>("engineering-failures", "provided", {
  list: {
    read: {
      "nothing failed, and nothing is damaged": (setup) => listed(setup, []),
      "a damaged Change": async (setup) => {
        const id = await setup.damageChange();
        return await listed(setup, [{ what: "a Mudança", id }]);
      },
    },
  },
});

/** `kept`: what it lists from now on. */
export function engineeringFailuresStandIn(): EngineeringFailures & { kept: Omit<Listed, "kind"> } {
  return {
    kept: { failures: [], unreadable: [] },
    async list() {
      return { kind: "read", ...this.kept };
    },
  };
}
