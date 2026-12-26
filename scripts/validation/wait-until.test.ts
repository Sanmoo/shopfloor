import assert from "node:assert/strict";
import { test } from "node:test";
import { waitUntil } from "./wait-until.ts";

await test("it ends when the condition holds", async () => {
  let asked = 0;
  await waitUntil("the third time", () => ++asked === 3);
  assert.equal(asked, 3);
});

await test("what never happens fails, and says what it was", async () => {
  await assert.rejects(
    waitUntil("the impossible", () => false, 20),
    /the impossible/,
  );
});
