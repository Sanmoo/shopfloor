import { contractTests } from "@factory/shared/contract-tests";
import { assert } from "vitest";
import type {
  AdministrationFailure,
  AdministrationFailures,
} from "../src/api/administration-failures.ts";

type Listed = Awaited<ReturnType<AdministrationFailures["list"]>>;

export type AdministrationFailuresSetup = {
  /** With a Controller running since 10:00 of 2026-12-24. */
  failures: AdministrationFailures;
  /** At 10:00, something changes, and `execution` breaks when it is told, with `Error: broken`. */
  fail: () => Promise<void>;
  /** The next notice to `execution` goes through. */
  advance: () => Promise<void>;
};

async function listed(
  { failures }: AdministrationFailuresSetup,
  expected: readonly AdministrationFailure[],
): Promise<Listed> {
  const answer = await failures.list();
  assert.deepEqual(answer, { kind: "read", failures: expected });
  return answer;
}

export const administrationFailuresContractTests = contractTests<
  AdministrationFailures,
  AdministrationFailuresSetup
>("administration-failures", "provided", {
  list: {
    read: {
      "nothing failed": (setup) => listed(setup, []),
      "a notice that fails, until it goes through": async (setup) => {
        await setup.fail();
        const answer = await listed(setup, [
          {
            object: "changes/execution",
            operation: "announce",
            times: 1,
            firstAt: "2026-12-24T10:00:00.000Z",
            nextAt: "2026-12-24T10:00:01.000Z",
            message: "Error: broken",
            exhausted: false,
          },
        ]);
        await setup.advance();
        await listed(setup, []);
        return answer;
      },
    },
  },
});

/** `kept`: what it lists from now on. */
export function administrationFailuresStandIn(): AdministrationFailures & {
  kept: readonly AdministrationFailure[];
} {
  return {
    kept: [],
    async list() {
      return { kind: "read", failures: this.kept };
    },
  };
}
