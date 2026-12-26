import assert from "node:assert/strict";
import { test } from "node:test";
import { overview } from "../overview.ts";

await test("the overview has one line per count", () => {
  assert.equal(overview({ running: 1, queued: 2 }), "running: 1\nqueued: 2");
});
