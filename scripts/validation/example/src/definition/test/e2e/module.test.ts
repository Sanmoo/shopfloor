import assert from "node:assert/strict";
import { test } from "node:test";
import { openDatabase } from "../../../shared/sqlite/index.ts";
import { createDefinition } from "../../module.ts";

await test("definition lists what was added", () => {
  const definition = createDefinition(openDatabase(":memory:"));
  definition.add("first");
  assert.deepEqual(definition.names(), ["first"]);
});
