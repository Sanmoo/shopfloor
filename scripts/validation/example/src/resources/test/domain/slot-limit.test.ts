import assert from "node:assert/strict";
import { test } from "node:test";
import { hasFreeSlot } from "../../domain/slot-limit.ts";

await test("a slot is free only below the limit", () => {
  assert.equal(hasFreeSlot(1, 2), true);
  assert.equal(hasFreeSlot(2, 2), false);
});
