import { contractTests } from "@factory/shared/contract-tests";
import { assert } from "vitest";
import type { SlotChanges } from "../src/api/slot-changes.ts";

export type SlotChangesSetup = {
  slotChanges: SlotChanges;
  /** A need asks for a slot, does not get it, and begins to wait. */
  wait: () => Promise<void>;
  /** How many times a slot was asked for, after everything that is due now, and before the clock moves. */
  requests: () => Promise<number>;
};

export const slotChangesContractTests = contractTests<SlotChanges, SlotChangesSetup>(
  "slot-changes",
  "inverted",
  {
    changed: {
      noted: {
        "a need that waits asks again, without waiting for its time": async (setup) => {
          const { slotChanges, wait, requests } = setup;
          await wait();
          const before = await requests();
          const answer = await slotChanges.changed();
          assert.isAbove(await requests(), before);
          return answer;
        },
        "with no need, nothing is asked for": async ({ slotChanges, requests }) => {
          const answer = await slotChanges.changed();
          assert.equal(await requests(), 0);
          return answer;
        },
        "once more, and the need still asks": async ({ slotChanges, wait, requests }) => {
          await wait();
          await slotChanges.changed();
          const before = await requests();
          const answer = await slotChanges.changed();
          assert.isAbove(await requests(), before);
          return answer;
        },
      },
    },
  },
);

/** `told`: how many times it was called. */
export function slotChangesStandIn(): SlotChanges & { told: number } {
  return {
    told: 0,
    async changed() {
      this.told += 1;
      return { kind: "noted" };
    },
  };
}
