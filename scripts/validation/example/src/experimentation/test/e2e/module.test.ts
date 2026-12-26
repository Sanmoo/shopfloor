import assert from "node:assert/strict";
import { test } from "node:test";
import { openDatabase } from "../../../shared/sqlite/index.ts";
import { createExperimentation } from "../../module.ts";

await test("experimentation lists what was added", () => {
  const experimentation = createExperimentation(openDatabase(":memory:"));
  experimentation.add("first");
  assert.deepEqual(experimentation.names(), ["first"]);
});
