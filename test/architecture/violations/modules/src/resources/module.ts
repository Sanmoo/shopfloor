import type { Slots } from "./api/slots.ts";
import { hasFreeSlot } from "./domain/slot.ts";

export function createResources(limit: number): { readonly slots: Slots } {
  const taken: string[] = [];
  return {
    slots: {
      async request({ work }) {
        if (!hasFreeSlot(taken.length, limit)) return { kind: "full" };
        taken.push(work);
        return { kind: "granted" };
      },
    },
  };
}
