import assert from "node:assert/strict";
import { test } from "node:test";
import { slotsStandIn } from "../../../resources/api-test/slots.ts";
import { openDatabase } from "../../../shared/sqlite/index.ts";
import { createSteering } from "../../module.ts";

await test("steering records the outcome of a ticket", async () => {
  const database = openDatabase(":memory:");
  await createSteering(database, slotsStandIn(1)).admit({ id: "t1", labels: ["ready"] });
  assert.equal(database.prepare("SELECT outcome FROM tickets").get()?.["outcome"], "started");
});
