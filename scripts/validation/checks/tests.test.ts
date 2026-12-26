import assert from "node:assert/strict";
import { test } from "node:test";
import type { ProcessResult } from "../run.ts";
import { notesOf } from "./tests.ts";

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
  const lines = ["contract: no queue", "missing: bubblewrap, git-2.31", "later"].map(
    (skip, index) => ({ file, name: `test ${index}`, result: "pass" as const, skip }),
  );
  assert.deepEqual(notesOf([{ ...result, lines }]), {
    Dispensados: [`${file} > test 0: no queue`],
    "Não rodou": [`${file} > test 1: não rodou: falta bubblewrap, git-2.31`],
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
