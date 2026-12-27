import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { judge } from "./judge.ts";
import type { TestLine } from "./reporter.ts";
import type { ProcessResult } from "./run.ts";

const file = "src/resources/test/domain/limit.test.ts";
const line = (extra: Partial<TestLine> = {}): TestLine => ({
  file,
  name: "limit",
  result: "pass",
  ...extra,
});
const ended = (extra: Partial<ProcessResult> = {}): ProcessResult => ({
  name: "resources",
  files: [file],
  lines: [line()],
  times: [],
  exitCode: 0,
  stderr: "",
  ...extra,
});

/** Each row of the table, with its reasons. No reason: it passes. */
const rows: readonly {
  situation: string;
  results: readonly ProcessResult[];
  reasons: readonly string[];
}[] = [
  { situation: "a test that passed", results: [ended()], reasons: [] },
  {
    situation: "a skip that the contract gives",
    results: [ended({ lines: [line({ skip: "contract: no queue here" })] })],
    reasons: [],
  },
  ...[true, "", "later", "contract:", "missing: bubblewrap"].map((skip) => ({
    situation: `another skip: ${JSON.stringify(skip)}`,
    results: [ended({ lines: [line({ skip })] })],
    reasons: [`skip sem um motivo aceito: ${skip}`],
  })),
  {
    situation: "a todo that passed",
    results: [ended({ lines: [line({ todo: true })] })],
    reasons: ["marcado com todo"],
  },
  {
    situation: "a todo with an accepted skip",
    results: [ended({ lines: [line({ todo: "x", skip: "contract: x" })] })],
    reasons: ["marcado com todo"],
  },
  {
    situation: "an expected failure",
    results: [ended({ lines: [line({ expectFailure: true })] })],
    reasons: ["marcado com expectFailure"],
  },
  {
    situation: "a file without any test",
    results: [ended({ lines: [] })],
    reasons: ["nenhum teste no arquivo"],
  },
  {
    situation: "a file that should have run, and no process ran it",
    results: [],
    reasons: ["devia rodar e não deixou resultado"],
  },
];

for (const { situation, results, reasons } of rows) {
  await test(situation, () => {
    const failures = judge(results, [file]);
    assert.deepEqual(
      failures.map(({ reason }) => reason),
      reasons,
    );
  });
}

await describe("the process", async () => {
  await test("a file whose process died left no result, and the process fails too", () => {
    const died = ended({ lines: [], exitCode: 1, stderr: "the process ended\n" });
    assert.deepEqual(judge([died], [file]), [
      { where: "resources", reason: "o processo saiu com 1: the process ended" },
      { where: file, reason: "devia rodar e não deixou resultado" },
    ]);
  });

  await test("only the exit code accuses", () => {
    assert.deepEqual(judge([ended({ exitCode: 1 })], [file]), [
      { where: "resources", reason: "o processo saiu com 1, e nenhum teste falhou" },
    ]);
  });

  await test("a signal is not an exit with zero", () => {
    assert.deepEqual(judge([ended({ exitCode: null })], [file]), [
      { where: "resources", reason: "o processo foi morto por um sinal" },
    ]);
  });

  await test("a failed test explains the exit code, unless there is an error text", () => {
    const failed = ended({ lines: [line({ result: "fail", error: "boom" })], exitCode: 1 });
    const test = { where: `${file} > limit`, reason: "boom" };
    assert.deepEqual(judge([failed], [file]), [test]);
    assert.deepEqual(judge([{ ...failed, stderr: "left open" }], [file]), [
      { where: "resources", reason: "o processo saiu com 1: left open" },
      test,
    ]);
  });
});
