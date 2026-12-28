import { contractTests } from "@factory/shared/contract-tests";
import { assert } from "vitest";
import type { Epoch } from "../src/api/epoch.ts";

export type EpochSetup = {
  /** Again over the same records, as after a restart. */
  open: () => Promise<Epoch>;
};

export const epochContractTests = contractTests<Epoch, EpochSetup>("epoch", "provided", {
  current: {
    known: {
      "1, also after a restart": async ({ open }) => {
        const epoch = await open();
        assert.deepEqual(await epoch.current(), { kind: "known", epoch: 1 });
        const answer = await (await open()).current();
        assert.deepEqual(answer, { kind: "known", epoch: 1 });
        return answer;
      },
    },
  },
});

export function epochStandIn(): Epoch & { advance(): void } {
  let epoch = 1;
  return {
    current: async () => ({ kind: "known", epoch }),
    advance() {
      epoch += 1;
    },
  };
}
