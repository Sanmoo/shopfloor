import assert from "node:assert/strict";
import { test } from "node:test";
import { createProgram } from "../program.ts";

await test("steering takes the slots that resources really has", async () => {
  const { steering } = createProgram(1);
  assert.equal(await steering.admit({ id: "t1", labels: ["ready"] }), "started");
  assert.equal(await steering.admit({ id: "t2", labels: ["ready"] }), "queued");
});
