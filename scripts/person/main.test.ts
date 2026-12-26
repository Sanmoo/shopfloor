import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { test } from "node:test";
import { fakeMachine } from "./fake-machine.ts";

const main = (...args: readonly string[]): { status: number | null; stderr: string } =>
  spawnSync(process.execPath, [`${import.meta.dirname}/main.ts`, ...args], { encoding: "utf8" });

await test("an unknown stage is refused, with the ones that exist", (t) => {
  fakeMachine(t);
  for (const args of [[], ["9.9"], ["toString"]]) {
    const { status, stderr } = main(...args);
    assert.equal(status, 1);
    assert.match(stderr, /npm run person -- <etapa>.*0\.1/);
  }
});

await test("without a terminal, nothing runs: a secret could not be read safely", (t) => {
  const machine = fakeMachine(t);
  const { status, stderr } = main("0.1");
  assert.equal(status, 1);
  assert.match(stderr, /terminal/);
  assert.deepEqual(machine.ghCalls(), []);
});
