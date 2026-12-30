import { contractTests } from "@factory/shared/contract-tests";
import { assert } from "vitest";
import type { ResourceChanges } from "../src/api/resource-changes.ts";
import type { Owner } from "../src/api/types.ts";

/** The module uses a sandbox of `owner`, which runs. */
export type ResourceChangesSetup = {
  /** Again over the same records, as after a restart. */
  open: () => Promise<ResourceChanges>;
  owner: Owner;
  /** From now on, `sandbox-situation` says that the sandbox ceased. */
  cease: () => void;
  /** How many times the module recorded that a sandbox ceased. */
  recorded: () => number;
};

export const resourceChangesContractTests = contractTests<ResourceChanges, ResourceChangesSetup>(
  "resource-changes",
  "inverted",
  {
    changed: {
      noted: {
        "what the sandbox became is recorded before the answer, and stays after a restart": async ({
          open,
          owner,
          cease,
          recorded,
        }) => {
          const changes = await open();
          cease();
          const answer = await changes.changed({ owner });
          assert.equal(recorded(), 1);
          await open();
          assert.equal(recorded(), 1);
          return answer;
        },
        "once more, also after a restart, changes nothing": async ({
          open,
          owner,
          cease,
          recorded,
        }) => {
          const changes = await open();
          cease();
          await changes.changed({ owner });
          await changes.changed({ owner });
          const answer = await (await open()).changed({ owner });
          assert.equal(recorded(), 1);
          return answer;
        },
        "an owner that the module does not know": async ({ open, cease, recorded }) => {
          const changes = await open();
          cease();
          const answer = await changes.changed({ owner: { type: "work", unit: "unknown" } });
          assert.equal(recorded(), 0);
          return answer;
        },
      },
    },
  },
);

export type ResourceChangesControls = {
  /** The owners whose notice got an answer, in order. */
  readonly received: Owner[];
  /** How many of the next calls throw. */
  failures: number;
};

export function resourceChangesStandIn(): ResourceChanges & ResourceChangesControls {
  const standIn: ResourceChanges & ResourceChangesControls = {
    received: [],
    failures: 0,
    async changed({ owner }) {
      if (standIn.failures > 0) {
        standIn.failures -= 1;
        throw new Error("the notice was not recorded");
      }
      standIn.received.push(owner);
      return { kind: "noted" };
    },
  };
  return standIn;
}
