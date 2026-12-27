import { contractCases } from "@factory/shared/contract-cases";
import type { Images } from "../src/api/images.ts";
import type { Slots } from "../src/api/slots.ts";

export type Both = Slots & Images;

export const slotsCases = contractCases<Slots, Slots>("slots", "provided", {
  request: {
    granted: { "while there is a slot": (slots) => slots.request({ work: "w1" }) },
    full: {
      "after the last slot": async (slots) => {
        await slots.request({ work: "w1" });
        return slots.request({ work: "w2" });
      },
    },
  },
});

export function slotsStandIn(limit: number): Slots {
  let taken = 0;
  return {
    async request() {
      if (taken === limit) return { kind: "full" };
      taken += 1;
      return { kind: "granted" };
    },
  };
}
