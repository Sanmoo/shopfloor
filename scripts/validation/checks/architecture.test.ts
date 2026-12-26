import assert from "node:assert/strict";
import { test } from "node:test";
import { exampleRepository } from "../example-repository.ts";
import { fakeClock } from "../fake-clock.ts";
import { validate } from "../validate.ts";
import { architecture } from "./architecture.ts";

async function check(files: Readonly<Record<string, string>>) {
  const example = exampleRepository();
  for (const [file, text] of Object.entries(files)) example.write(file, text);
  const options = { mode: "ci", base: "origin/main", root: example.root } as const;
  const { results, failures } = await validate({
    ...options,
    checks: [architecture],
    clock: fakeClock(),
  });
  return { ran: results.length > 0, failures };
}

await test("each accusation is a failure, with the file, the reason and the rule", async () => {
  const { failures } = await check({
    "src/payments/pay.ts": "",
    "src/cli/run.js": "",
    // The mistakes on purpose do not count.
    "scripts/validation/example/src/payments/pay.ts": "",
  });
  assert.deepEqual(failures, [
    {
      where: "src/payments",
      reason: "a pasta não está na tabela de partes (arquitetura: parts/unknown-folder)",
    },
    {
      where: "src/cli/run.js",
      reason:
        "em src/, só há código .ts, factory.mjs na montagem e o programa em Go (arquitetura: structure/not-typescript)",
    },
  ]);
});

await test("it runs on every change, except when only documentation changes", async () => {
  assert.deepEqual(await check({ "src/cli/note.ts": "" }), { ran: true, failures: [] });
  assert.deepEqual(await check({ "docs/note.md": "" }), { ran: false, failures: [] });
});
