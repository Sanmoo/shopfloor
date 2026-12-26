import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fakeFetch } from "../fake-fetch.ts";
import { fakeMachine } from "../fake-machine.ts";
import { fakeTerminal } from "../fake-terminal.ts";
import { lizard } from "./lizard.ts";

const key = `liz_${"k".repeat(32)}`;

const account = fakeFetch((request) =>
  request.url === "https://lizard.build/api/auth/me" && request.headers.get("X-API-Key") === key
    ? [200, { scoped: true, scopes: [{ type: "project", id: "p1", name: "shopfloor-acceptance" }] }]
    : [401, { error: "Not authenticated" }],
);

await test("a key that reads the account is stored, and never shown", async (t) => {
  const machine = fakeMachine(t);
  const terminal = fakeTerminal(key);
  await lizard(terminal, account).run();
  assert.equal(readFileSync(join(machine.copies, "LIZARD_API_KEY"), "utf8"), key);
  assert.doesNotMatch(terminal.shown.join("\n"), /kkk/);
  assert.doesNotMatch(terminal.shown.join("\n"), /conta inteira/);
});

await test("a key without a scope is stored, and the person learns that it reaches the whole account", async (t) => {
  fakeMachine(t);
  const terminal = fakeTerminal(key);
  await lizard(
    terminal,
    fakeFetch(() => [200, { id: "u1", username: "octocat", plan: "pro" }]),
  ).run();
  assert.match(terminal.shown.join("\n"), /conta inteira/);
});

await test("a refused key is stored nowhere", async (t) => {
  const machine = fakeMachine(t);
  await assert.rejects(lizard(fakeTerminal("liz_errada"), account).run(), /a Lizard respondeu 401/);
  assert.deepEqual(machine.ghCalls(), []);
  assert.equal(existsSync(machine.copies), false);
});
