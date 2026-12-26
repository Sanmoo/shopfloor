import { existsSync } from "node:fs";
import { contractCases } from "../../shared/contract-cases/index.ts";
import type { Slots } from "../api/slots.ts";

export const slotsCases = contractCases<Slots, Slots>("slots", "provided", {
  request: {
    granted: { "while there is a slot": (slots) => slots.request({ work: "w1" }) },
    full: { "after the last slot": (slots) => slots.request({ work: "w2" }) },
  },
});

export function slotsStandIn(limit: number): Slots {
  return {
    request: async ({ work }) => ({ kind: limit > 0 && !existsSync(work) ? "granted" : "full" }),
  };
}
