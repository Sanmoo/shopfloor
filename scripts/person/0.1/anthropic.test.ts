import assert from "node:assert/strict";
import { existsSync, rmSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { fakeMachine } from "../fake-machine.ts";
import { fakeTerminal } from "../fake-terminal.ts";
import { anthropic } from "./anthropic.ts";

const token = `sk-ant-oat01-${"a".repeat(95)}`;

await test("the token goes only to GitHub, and the person is told to clean the terminal", async (t) => {
  const machine = fakeMachine(t);
  const terminal = fakeTerminal("s", "", token);
  await anthropic(terminal).run();
  const [set] = machine.ghCalls();
  assert.equal(set?.stdin, token);
  assert.equal(set?.args[2], "CLAUDE_CODE_OAUTH_TOKEN");
  assert.equal(existsSync(machine.copies), false);
  assert.ok(machine.claudeRan("setup-token"));
  assert.doesNotMatch(terminal.shown.join("\n"), /aaa/);
  assert.match(terminal.shown.at(-1) ?? "", /limpe a tela e o histórico/);
});

await test("with the extra balance on, no token is created", async (t) => {
  const machine = fakeMachine(t);
  await assert.rejects(anthropic(fakeTerminal("n")).run(), /saldo extra/);
  assert.equal(machine.claudeRan("setup-token"), false);
  assert.deepEqual(machine.ghCalls(), []);
});

await test("a value without the form of the token is not stored, and the terminal still has to be cleaned", async (t) => {
  const machine = fakeMachine(t);
  for (const wrong of [`sk-ant-api03-${"a".repeat(95)}`, token.slice(0, 80), `${token} x`]) {
    const terminal = fakeTerminal("s", "", wrong);
    await assert.rejects(anthropic(terminal).run(), /não tem a forma/);
    assert.match(terminal.shown.at(-1) ?? "", /limpe a tela e o histórico/);
  }
  assert.deepEqual(machine.ghCalls(), []);
});

await test("a window where the token would break in two lines is refused before the token exists", async (t) => {
  const machine = fakeMachine(t);
  const terminal = Object.assign(fakeTerminal("s", ""), { columns: 119 });
  await assert.rejects(anthropic(terminal).run(), /119 colunas/);
  assert.equal(machine.claudeRan("setup-token"), false);
});

await test("the person learns that the form of the token is not documented", async (t) => {
  fakeMachine(t);
  const terminal = fakeTerminal("s", "", token);
  await anthropic(terminal).run();
  assert.match(terminal.shown.join("\n"), /Não confirmado na documentação: .*sk-ant-oat/);
});

await test("without Claude Code on the machine, the part waits", async (t) => {
  const machine = fakeMachine(t);
  assert.deepEqual(await anthropic(fakeTerminal()).missing(), []);
  rmSync(join(machine.bin, "claude"));
  assert.deepEqual(await anthropic(fakeTerminal()).missing(), ["o programa `claude`"]);
});
