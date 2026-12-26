import assert from "node:assert/strict";
import { test } from "node:test";
import { fakeTerminal } from "./fake-terminal.ts";
import { type Part, runParts } from "./run-parts.ts";

interface FakePart extends Part {
  readonly runs: () => number;
}

function fakePart(
  name: string,
  { lacks = [], fails = false }: { lacks?: string[]; fails?: boolean } = {},
): FakePart {
  let runs = 0;
  let done = false;
  return {
    name,
    writes: [],
    runs: () => runs,
    missing: () => Promise.resolve(lacks),
    isDone: () => Promise.resolve(done),
    run: () => {
      runs += 1;
      if (fails) return Promise.reject(new Error("o serviço recusou"));
      done = true;
      return Promise.resolve();
    },
  };
}

await test("a failed part does not stop the next, and the end lists it; the next run says what is done", async () => {
  const [first, second, third] = [
    fakePart("Primeira"),
    fakePart("Segunda", { fails: true }),
    fakePart("Terceira"),
  ];
  const parts = [first, second, third];

  const firstRun = fakeTerminal();
  assert.equal(await runParts(parts, firstRun), false);
  assert.equal(third.runs(), 1);
  assert.equal(firstRun.shown.at(-1), "Falhou: Segunda.");
  assert.ok(firstRun.shown.includes("Falhou: o serviço recusou"));

  const secondRun = fakeTerminal("n", "n");
  assert.equal(await runParts(parts, secondRun), false);
  assert.equal(secondRun.shown[1], "Já foi feita. Refazer?");
  assert.equal(first.runs(), 1);
  assert.equal(second.runs(), 2);
});

await test("when the person gives up, no other part runs, and it is not a failure of the part", async () => {
  const abandonment = new AbortController();
  const terminal = { ...fakeTerminal(), givenUp: abandonment.signal };
  const [first, second] = [fakePart("Primeira"), fakePart("Segunda")];
  const run = (): Promise<void> => {
    abandonment.abort(new Error("a pessoa desistiu"));
    return Promise.reject(new Error("a pergunta foi interrompida"));
  };
  await assert.rejects(runParts([{ ...first, run }, second], terminal), /a pessoa desistiu/);
  assert.equal(second.runs(), 0);
  assert.doesNotMatch(terminal.shown.join("\n"), /Falhou/);
  // Also when it happens where nothing asks.
  await assert.rejects(runParts([second], terminal), /a pessoa desistiu/);
  assert.equal(second.runs(), 0);
});

await test("a done part runs again when the person asks for it", async () => {
  const part = fakePart("Primeira");
  await runParts([part], fakeTerminal());
  assert.equal(await runParts([part], fakeTerminal("s")), true);
  assert.equal(part.runs(), 2);
});

await test("a part that lacks something says what, does not run and is not a failure", async () => {
  const waiting = fakePart("Primeira", { lacks: ["o programa em Go", "a chave"] });
  const terminal = fakeTerminal();
  assert.equal(await runParts([waiting, fakePart("Segunda")], terminal), true);
  assert.equal(waiting.runs(), 0);
  assert.ok(terminal.shown.includes("Ainda não dá. Falta: o programa em Go, a chave."));
  assert.equal(terminal.shown.at(-1), "Ainda não dá: Primeira.");
});
