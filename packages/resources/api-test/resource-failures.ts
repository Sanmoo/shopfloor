import { contractTests } from "@factory/shared/contract-tests";
import { assert } from "vitest";
import type { ResourceFailures } from "../src/api/resource-failures.ts";

type Listed = Awaited<ReturnType<ResourceFailures["list"]>>;

/** W1 has a sandbox in use, an image and an access. */
export type ResourceFailuresSetup = {
  failures: ResourceFailures;
  /** At 10:00:00 of 2026-12-28 Execution is told that the sandbox is ready, and breaks with `Error: broken`. Gives back the sandbox. */
  fail: () => Promise<string>;
  /** The same notice goes through, one second later. */
  advance: () => Promise<void>;
  /** Damages the record of each one. Gives back their identities. */
  damage: () => Promise<Readonly<Record<"sandbox" | "image" | "grant", string>>>;
};

async function listed(
  { failures }: ResourceFailuresSetup,
  expected: Partial<Listed>,
): Promise<Listed> {
  const answer = await failures.list();
  assert.deepEqual(answer, { kind: "read", failures: [], unreadable: [], ...expected });
  return answer;
}

/** What is listed of the notice that broke. */
export const failureOf = (resource: string): Listed["failures"][number] => ({
  object: `resource/${resource}`,
  operation: "tell-execution",
  times: 1,
  firstAt: "2026-12-28T10:00:00.000Z",
  nextAt: "2026-12-28T10:00:01.000Z",
  message: "Error: broken",
  exhausted: false,
});

export const resourceFailuresContractTests = contractTests<ResourceFailures, ResourceFailuresSetup>(
  "resource-failures",
  "provided",
  {
    list: {
      read: {
        "nothing failed, and nothing is damaged": (setup) => listed(setup, {}),
        "an operation that breaks, until it goes through": async (setup) => {
          const resource = await setup.fail();
          const answer = await listed(setup, { failures: [failureOf(resource)] });
          await setup.advance();
          await listed(setup, {});
          return answer;
        },
        "the damaged records": async (setup) => {
          const { sandbox, image, grant } = await setup.damage();
          return await listed(setup, {
            unreadable: [
              { what: "a Sandbox", id: sandbox },
              { what: "a Imagem", id: image },
              { what: "a Concessão", id: grant },
            ],
          });
        },
      },
    },
  },
);

/** `kept`: what it lists from now on. */
export function resourceFailuresStandIn(): ResourceFailures & { kept: Omit<Listed, "kind"> } {
  return {
    kept: { failures: [], unreadable: [] },
    async list() {
      return { kind: "read", ...this.kept };
    },
  };
}
