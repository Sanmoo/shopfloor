import assert from "node:assert/strict";
import { test } from "node:test";
import { exampleRepository } from "../example-repository.ts";
import { fakeClock } from "../fake-clock.ts";
import { formatReport } from "../report.ts";
import type { ProcessResult } from "../run.ts";
import { validate } from "../validate.ts";
import { notesOf, tests } from "./tests.ts";

const file = "src/steering/test/application/journeys.test.ts";
const result: ProcessResult = {
  name: "src/steering",
  files: [file],
  lines: [],
  times: [],
  exitCode: 0,
  stderr: "",
};

await test("the accepted skips go to the report, each one in its section", () => {
  const lines = ["contract: no queue", "missing: bubblewrap, user-namespaces", "later"].map(
    (skip, index) => ({ file, name: `test ${index}`, result: "pass" as const, skip }),
  );
  assert.deepEqual(notesOf([{ ...result, lines }]), {
    Dispensados: [`${file} > test 0: no queue`],
    "Não rodou": [`${file} > test 1: não rodou: falta bubblewrap, user-namespaces`],
    Avisos: [],
  });
});

await test("only the watched files are warned about, above two seconds", () => {
  const warnings = (path: string, milliseconds: number) =>
    notesOf([{ ...result, times: [{ file: path, milliseconds }] }]).Avisos;
  assert.deepEqual(warnings(file, 2001), [`${file} passou de 2 s`]);
  assert.deepEqual(warnings(file, 2000), []);
  assert.deepEqual(warnings("src/steering/test/domain/a.test.ts", 9000), []);
});

await test("a changed file of test/full/ of the assembly runs, alone or with every other", async () => {
  const example = exampleRepository();
  const bad = "src/assembly/test/full/bad.test.ts";
  example.write(
    bad,
    'import { test } from "node:test";\nawait test("bad", () => {\n  throw new Error("boom");\n});\n',
  );
  const run = async () => {
    const options = { mode: "ci", base: "origin/main", root: example.root } as const;
    return await validate({ ...options, checks: [tests], clock: fakeClock() });
  };
  const alone = await run();
  assert.deepEqual(
    alone.failures.map(({ where }) => where),
    [`${bad} > bad`],
  );
  assert.doesNotMatch(formatReport(alone), /só na integral: .*bad\.test\.ts/);
  example.change("src/assembly/program.ts");
  const together = await run();
  assert.deepEqual(
    together.failures.map(({ where }) => where),
    [`${bad} > bad`],
  );
  assert.match(formatReport(together), /- assembly, por .*: todos os testes, .*bad\.test\.ts/);
});
