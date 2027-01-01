import { contractTests } from "@factory/shared/contract-tests";
import { assert } from "vitest";
import type { EngineeringFailures } from "../src/api/engineering-failures.ts";

type Listed = Awaited<ReturnType<EngineeringFailures["list"]>>;
export type Damaged = "a Mudança" | "a Publicação" | "o PR" | "o comentário";

export type EngineeringFailuresSetup = {
  failures: EngineeringFailures;
  /** Registers a unit and damages its record of this kind. Gives back the unit. */
  damage: (what: Damaged) => Promise<string>;
  /** At 10:00 of 2026-12-26, the first copy of the repository 777 breaks, with `Error: broken`. */
  fail: () => Promise<void>;
  /** The same copy goes through, one second later. */
  advance: () => Promise<void>;
};

async function listed(
  { failures }: EngineeringFailuresSetup,
  expected: Partial<Listed>,
): Promise<Listed> {
  const answer = await failures.list();
  assert.deepEqual(answer, { kind: "read", failures: [], unreadable: [], ...expected });
  return answer;
}

async function damaged(setup: EngineeringFailuresSetup, what: Damaged): Promise<Listed> {
  const id = await setup.damage(what);
  return await listed(setup, { unreadable: [{ what, id }] });
}

export const engineeringFailuresContractTests = contractTests<
  EngineeringFailures,
  EngineeringFailuresSetup
>("engineering-failures", "provided", {
  list: {
    read: {
      "nothing failed, and nothing is damaged": (setup) => listed(setup, {}),
      "an operation that breaks, until it goes through": async (setup) => {
        await setup.fail();
        const failure = {
          object: "repository/777",
          operation: "copy",
          times: 1,
          firstAt: "2026-12-26T10:00:00.000Z",
          nextAt: "2026-12-26T10:00:01.000Z",
          message: "Error: broken",
          exhausted: false,
        };
        const answer = await listed(setup, { failures: [failure] });
        await setup.advance();
        await listed(setup, {});
        return answer;
      },
      "a damaged Change": (setup) => damaged(setup, "a Mudança"),
      "a damaged Publication": (setup) => damaged(setup, "a Publicação"),
      "a damaged pull request": (setup) => damaged(setup, "o PR"),
      "a damaged comment": (setup) => damaged(setup, "o comentário"),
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
