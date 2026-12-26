import assert from "node:assert/strict";
import { test } from "node:test";
import { openDatabase } from "../../../shared/sqlite/index.ts";
import { createAdministration } from "../../module.ts";

await test("administration lists what was added", () => {
  const administration = createAdministration(openDatabase(":memory:"));
  administration.add("first");
  assert.deepEqual(administration.names(), ["first"]);
});
