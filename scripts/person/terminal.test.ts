import assert from "node:assert/strict";
import { PassThrough } from "node:stream";
import { test } from "node:test";
import { setTimeout } from "node:timers/promises";
import { openTerminal } from "./terminal.ts";

const secret = "valor-que-ninguem-ve";

/** A keyboard and a screen. In raw mode the terminal echoes nothing, so all echo comes from the script. */
function fakeConsole() {
  const rawModes: boolean[] = [];
  const input = Object.assign(new PassThrough(), {
    isTTY: true,
    setRawMode: (raw: boolean) => rawModes.push(raw),
  });
  const output = new PassThrough();
  let screen = "";
  output.on("data", (chunk: Buffer) => {
    screen += chunk.toString();
  });
  return {
    terminal: openTerminal(input, output),
    type: (keys: string) => input.write(keys),
    screen: () => screen,
    rawModes,
  };
}

await test("a secret is read without any echo, with the terminal echo off", async () => {
  const { terminal, type, screen, rawModes } = fakeConsole();
  const answer = terminal.askSecret("Cole o token");
  type(secret);
  type("\r");
  assert.equal(await answer, secret);
  assert.match(screen(), /Cole o token/);
  assert.doesNotMatch(screen(), /valor|ninguem/);
  // Also between two questions: what arrives there must not show either.
  assert.deepEqual(rawModes, [true]);
  terminal[Symbol.dispose]();
  assert.deepEqual(rawModes, [true, false]);
});

await test("the rest of a pasted secret that arrives later still refuses it, and is not shown", async () => {
  const { terminal, type, screen } = fakeConsole();
  const answer = terminal.askSecret("Cole o token");
  type("valor-que\n");
  const refused = assert.rejects(answer, /mais de uma linha/);
  await setTimeout(30);
  type("ninguem-ve\n");
  await refused;
  assert.doesNotMatch(screen(), /valor|ninguem/);
});

await test("what is typed when nobody asked is neither shown nor an answer", async () => {
  const { terminal, type, screen } = fakeConsole();
  type(`${secret}\r`);
  await setTimeout(10);
  const answer = terminal.ask("App ID");
  type("42\r");
  assert.equal(await answer, "42");
  assert.doesNotMatch(screen(), /valor|ninguem/);
});

await test("Ctrl+C gives up: this question and the next ones reject", async () => {
  const { terminal, type } = fakeConsole();
  const answer = terminal.askSecret("Cole o token");
  type("\u0003");
  await assert.rejects(answer, /desistiu/);
  assert.equal(terminal.givenUp.aborted, true);
  await assert.rejects(terminal.ask("App ID"), /desistiu/);
});

await test("Ctrl+C when nobody asked is not lost, and the person learns when it counts", async () => {
  const { terminal, type, screen } = fakeConsole();
  type("\u0003");
  await setTimeout(10);
  assert.equal(terminal.givenUp.aborted, true);
  assert.match(screen(), /Desistindo/);
});

await test("a program that takes the terminal finds it in its usual mode", async () => {
  const { terminal, type, screen, rawModes } = fakeConsole();
  const during = await terminal.lend(async () => {
    type("para o programa\r");
    await setTimeout(10);
    return [...rawModes];
  });
  assert.deepEqual(during, [true, false]);
  assert.deepEqual(rawModes, [true, false, true]);
  assert.doesNotMatch(screen(), /programa/);
});

await test("a secret pasted in more than one line is refused, and no piece of it is shown", async () => {
  const { terminal, type, screen } = fakeConsole();
  const answer = terminal.askSecret("Cole o token");
  type("valor-que\rninguem-ve");
  await assert.rejects(answer, /mais de uma linha/);
  assert.doesNotMatch(screen(), /valor|ninguem/);
});

await test("an ordinary question shows what is typed and trims the answer", async () => {
  const { terminal, type, screen } = fakeConsole();
  const answer = terminal.ask("App ID");
  type(" 42 \r");
  assert.equal(await answer, "42");
  assert.match(screen(), /42/);
});

await test("only an explicit yes confirms", async () => {
  for (const [typed, expected] of [
    ["s", true],
    ["Sim", true],
    ["n", false],
    ["", false],
  ] as const) {
    const { terminal, type } = fakeConsole();
    const answer = terminal.confirm("Apagar?");
    type(`${typed}\r`);
    assert.equal(await answer, expected, typed);
  }
});

await test("the end of the input is an error, and not an answer", async () => {
  const { terminal, type } = fakeConsole();
  const answer = terminal.askSecret("Cole o token");
  type("\u0004");
  await assert.rejects(answer, /entrada foi fechada/);
});
