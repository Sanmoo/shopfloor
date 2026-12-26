import assert from "node:assert/strict";
import { test } from "node:test";
import type { Slots } from "../api/slots.ts";

export async function slotsCases(
  implementation: "stand-in" | "real",
  create: (limit: number) => Slots,
) {
  await test(`slots, ${implementation}: grants up to the limit and then answers full`, async () => {
    const slots = create(1);
    assert.deepEqual(await slots.request({ work: "w1" }), { kind: "granted" });
    assert.deepEqual(await slots.request({ work: "w2" }), { kind: "full" });
  });
}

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
