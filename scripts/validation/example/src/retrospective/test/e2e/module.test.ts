import assert from "node:assert/strict";
import { test } from "node:test";
import { slotsStandIn } from "../../../resources/api-test/slots.ts";
import { openDatabase } from "../../../shared/sqlite/index.ts";
import { createRetrospective } from "../../module.ts";

await test("retrospective records the refusal rate", async () => {
  const database = openDatabase(":memory:");
  const slots = slotsStandIn(1);
  const answers = [await slots.request({ work: "w1" }), await slots.request({ work: "w2" })];
  createRetrospective(database).measure(answers);
  assert.equal(database.prepare("SELECT refusals FROM measures").get()?.["refusals"], 0.5);
});
