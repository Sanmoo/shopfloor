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
const both = ["ci", "full"] as const;

/** Each row of the table, with the reasons in each mode. No reason: it passes. */
const rows: readonly {
  situation: string;
  results: readonly ProcessResult[];
  ci: readonly string[];
  full: readonly string[];
}[] = [
  { situation: "a test that passed", results: [ended()], ci: [], full: [] },
  {
    situation: "a skip that the contract gives",
    results: [ended({ lines: [line({ skip: "contract: no queue here" })] })],
    ci: [],
    full: [],
  },
  {
    situation: "a skip for a missing piece",
    results: [ended({ lines: [line({ skip: "missing: bubblewrap, user-namespaces" })] })],
    ci: [],
    full: ["não rodou: falta bubblewrap, user-namespaces"],
  },
  ...[
    true,
    "",
    "later",
    "missing: ",
    "contract:",
    "not missing: bubblewrap",
    "missing: go",
    "missing: bubblewrap, git",
    "missing: bubblewrap,user-namespaces",
  ].map((skip) => ({
    situation: `another skip: ${JSON.stringify(skip)}`,
    results: [ended({ lines: [line({ skip })] })],
    ci: [`skip sem um motivo aceito: ${skip}`],
    full: [`skip sem um motivo aceito: ${skip}`],
  })),
  {
    situation: "a todo that passed",
    results: [ended({ lines: [line({ todo: true })] })],
    ci: ["marcado com todo"],
    full: ["marcado com todo"],
  },
  {
    situation: "a todo with an accepted skip",
    results: [ended({ lines: [line({ todo: "x", skip: "contract: x" })] })],
    ci: ["marcado com todo"],
    full: ["marcado com todo"],
  },
  {
    situation: "an expected failure",
    results: [ended({ lines: [line({ expectFailure: true })] })],
    ci: ["marcado com expectFailure"],
    full: ["marcado com expectFailure"],
  },
  {
    situation: "a file without any test",
    results: [ended({ lines: [] })],
    ci: ["nenhum teste no arquivo"],
    full: ["nenhum teste no arquivo"],
  },
  {
    situation: "a file that should have run, and no process ran it",
    results: [],
    ci: ["devia rodar e não deixou resultado"],
    full: ["devia rodar e não deixou resultado"],
  },
];

for (const { situation, results, ...reasons } of rows) {
  for (const mode of both) {
    await test(`${mode}: ${situation}`, () => {
      const failures = judge(results, [file], mode);
      assert.deepEqual(
        failures.map(({ reason }) => reason),
        reasons[mode],
      );
    });
  }
}

await describe("the process", async () => {
  await test("a file whose process died left no result, and the process fails too", () => {
    const died = ended({ lines: [], exitCode: 1, stderr: "the process ended\n" });
    assert.deepEqual(judge([died], [file], "ci"), [
      { where: "resources", reason: "o processo saiu com 1: the process ended" },
      { where: file, reason: "devia rodar e não deixou resultado" },
    ]);
  });

  await test("only the exit code accuses", () => {
    assert.deepEqual(judge([ended({ exitCode: 1 })], [file], "ci"), [
      { where: "resources", reason: "o processo saiu com 1, e nenhum teste falhou" },
    ]);
  });

  await test("a signal is not an exit with zero", () => {
    assert.deepEqual(judge([ended({ exitCode: null })], [file], "ci"), [
      { where: "resources", reason: "o processo foi morto por um sinal" },
    ]);
  });

  await test("a failed test explains the exit code, unless there is an error text", () => {
    const failed = ended({ lines: [line({ result: "fail", error: "boom" })], exitCode: 1 });
    const test = { where: `${file} > limit`, reason: "boom" };
    assert.deepEqual(judge([failed], [file], "ci"), [test]);
    assert.deepEqual(judge([{ ...failed, stderr: "left open" }], [file], "ci"), [
      { where: "resources", reason: "o processo saiu com 1: left open" },
      test,
    ]);
  });
});
