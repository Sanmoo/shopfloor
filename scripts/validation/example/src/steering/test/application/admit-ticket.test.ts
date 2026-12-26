import assert from "node:assert/strict";
import { test } from "node:test";
import { slotsStandIn } from "../../../resources/api-test/slots.ts";
import { admitTicket } from "../../application/admit-ticket.ts";

await test("a ticket starts while there is a slot, and then waits", async () => {
  const slots = slotsStandIn(1);
  assert.equal(await admitTicket(slots, { id: "t1", labels: ["ready"] }), "started");
  assert.equal(await admitTicket(slots, { id: "t2", labels: ["ready"] }), "queued");
});

await test("a ticket without the label is ignored", async () => {
  assert.equal(await admitTicket(slotsStandIn(1), { id: "t1", labels: [] }), "ignored");
});
