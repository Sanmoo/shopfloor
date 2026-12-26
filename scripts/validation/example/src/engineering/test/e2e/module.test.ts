import assert from "node:assert/strict";
import { test } from "node:test";
import { openDatabase } from "../../../shared/sqlite/index.ts";
import { createEngineering } from "../../module.ts";

await test("engineering lists what was added", () => {
  const engineering = createEngineering(openDatabase(":memory:"));
  engineering.add("first");
  assert.deepEqual(engineering.names(), ["first"]);
});
