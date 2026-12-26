import assert from "node:assert/strict";
import { test } from "node:test";
import { openDatabase } from "../../../shared/sqlite/index.ts";
import { createExecution } from "../../module.ts";

await test("execution lists what was added", () => {
  const execution = createExecution(openDatabase(":memory:"));
  execution.add("first");
  assert.deepEqual(execution.names(), ["first"]);
});
