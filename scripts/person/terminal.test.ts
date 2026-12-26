import assert from "node:assert/strict";
import { PassThrough } from "node:stream";
import { test } from "node:test";
import { openTerminal, type Terminal } from "./terminal.ts";

const secret = "valor-que-ninguem-ve";

/** A keyboard and a screen. In raw mode the terminal echoes nothing, so all echo comes from the script. */
function fakeConsole(): {
  terminal: Terminal;
  type: (keys: string) => void;
  screen: () => string;
  rawModes: boolean[];
} {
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
    type: (keys) => input.write(keys),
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
  assert.deepEqual(rawModes, [true, false]);
  assert.match(screen(), /Cole o token/);
  assert.doesNotMatch(screen(), /valor|ninguem/);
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
