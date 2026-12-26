import assert from "node:assert/strict";
import { test } from "node:test";
import { fakeMachine } from "../fake-machine.ts";
import { recordsKey } from "./records-key.ts";

await test("the key is 32 random bytes in base64, new at each run", async (t) => {
  const machine = fakeMachine(t);
  await recordsKey().run();
  await recordsKey().run();
  const keys = machine.ghCalls().map(({ stdin }) => stdin);
  assert.equal(new Set(keys).size, 2);
  for (const key of keys) {
    assert.match(key, /^[A-Za-z0-9+/]{43}=$/);
    assert.equal(Buffer.from(key, "base64").length, 32);
  }
});
