import assert from "node:assert/strict";
import { test } from "node:test";
import { refusalRate } from "../../domain/refusals.ts";

await test("the refusal rate is zero when nothing was asked", () => {
  assert.equal(refusalRate(0, 0), 0);
  assert.equal(refusalRate(1, 4), 0.25);
});
