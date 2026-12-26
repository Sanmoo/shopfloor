import assert from "node:assert/strict";
import { test } from "node:test";
import { openDatabase } from "../../../shared/sqlite/index.ts";
import { createExecution } from "../../module.ts";

await test("execution lists a thousand attempts", () => {
  const execution = createExecution(openDatabase(":memory:"));
  for (let attempt = 0; attempt < 1000; attempt += 1) execution.add(`attempt ${attempt}`);
  assert.equal(execution.names().length, 1000);
});
