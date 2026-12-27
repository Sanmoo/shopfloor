import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, test } from "node:test";
import { judge } from "./judge.ts";
import { runTests } from "./run.ts";

const temporary = mkdtempSync(join(tmpdir(), "run-"));
// Not an `after` hook: outside a group, Node runs it between two awaited groups.
process.on("exit", () => rmSync(temporary, { recursive: true }));

type Files = Readonly<Record<string, string>>;

function folderWith(files: Files): string {
  const root = mkdtempSync(join(temporary, "part-"));
  for (const [name, text] of Object.entries(files)) {
    writeFileSync(join(root, name), `import { before, describe, test } from "node:test";\n${text}`);
  }
  return root;
}

/** Runs the test files as one package, and judges. */
async function verdict(files: Files, expected?: readonly string[]) {
  const names = expected ?? Object.keys(files).filter((name) => name.endsWith(".test.ts"));
  const result = await runTests(folderWith(files), names);
  return { result, failures: judge(result, names) };
}

/** The failures, each with only the first line of its reason. */
async function failuresOf(...args: Parameters<typeof verdict>) {
  const { failures } = await verdict(...args);
  return failures.map(({ where, reason }) => `${where}: ${reason.split("\n")[0]}`);
}

const passes = `test("passes", () => {});`;

await describe("entry point", { concurrency: true }, async () => {
  await test("files that pass are approved, each test with its file", async () => {
    const { result, failures } = await verdict({
      "a.test.ts": `${passes} describe("in", () => { test("deep", () => {}); });`,
      "b.test.ts": passes,
    });
    assert.deepEqual(failures, []);
    assert.deepEqual(result, {
      coverage: [],
      lines: [
        { file: "a.test.ts", name: "passes", result: "pass" },
        { file: "a.test.ts", name: "in > deep", result: "pass" },
        { file: "b.test.ts", name: "passes", result: "pass" },
      ],
      exitCode: 0,
      stderr: "",
    });
  });

  await test("a test that a common file declares belongs to the file that called it", async () => {
    const { result } = await verdict({
      "a.test.ts": `import { cases } from "./cases.ts"; cases();`,
      "cases.ts": `export const cases = () => { test("case", () => {}); };`,
    });
    assert.deepEqual(result.lines, [{ file: "a.test.ts", name: "case", result: "pass" }]);
  });

  await test("a test that fails", async () => {
    const files = { "a.test.ts": `${passes} test("bad", () => { throw new Error("boom"); });` };
    assert.deepEqual(await failuresOf(files), ["a.test.ts > bad: Error: boom"]);
  });

  await test("a test that fails, with an option of Node forgotten in the terminal", async () => {
    process.env["NODE_OPTIONS"] = "--test-skip-pattern=bad";
    try {
      const files = { "a.test.ts": `${passes} test("bad", () => { throw new Error("boom"); });` };
      assert.deepEqual(await failuresOf(files), ["a.test.ts > bad: Error: boom"]);
    } finally {
      delete process.env["NODE_OPTIONS"];
    }
  });

  await test("a hook that fails", async () => {
    const files = {
      "a.test.ts": `${passes} describe("in", () => { before(() => { throw new Error("boom"); }); });`,
    };
    assert.deepEqual(await failuresOf(files), ["a.test.ts > in: Error: boom"]);
  });

  await test("a file that breaks while it loads", async () => {
    const files = { "a.test.ts": `throw new Error("broken");`, "b.test.ts": passes };
    assert.deepEqual(await failuresOf(files), ["a.test.ts: Error: broken"]);
  });

  await test("a file that is not there", async () => {
    const [failure, ...others] = await failuresOf({}, ["absent.test.ts"]);
    assert.match(failure ?? "", /^absent\.test\.ts: .*Cannot find module/);
    assert.deepEqual(others, []);
  });

  await test("process.exit(0) in the middle", async () => {
    const files = { "a.test.ts": `test("exits", () => { process.exit(0); }); ${passes}` };
    assert.deepEqual(await failuresOf(files), [
      "o processo dos testes: saiu com 1: the process ended before the tests did",
      "a.test.ts: devia rodar e não deixou resultado",
    ]);
  });

  await test("an error after the end: every line passed, and only the exit code accuses", async () => {
    const { result, failures } = await verdict({
      "a.test.ts": `test("late", () => { setTimeout(() => { throw new Error("boom"); }, 100); });`,
    });
    assert.deepEqual(result.lines, [{ file: "a.test.ts", name: "late", result: "pass" }]);
    assert.equal(failures.length, 1);
    assert.match(
      failures[0]?.reason ?? "",
      /^saiu com 1: .*"late".* after the test ended.*Error: boom/,
    );
  });

  // The limit of ten seconds is the real one, so this test needs more than that.
  await test("a promise that does not end", { timeout: 30_000 }, async () => {
    const files = { "a.test.ts": `test("stuck", () => new Promise(() => {})); ${passes}` };
    assert.deepEqual(await failuresOf(files), ["a.test.ts > stuck: test timed out after 10000ms"]);
  });

  await test("a forgotten timer", async () => {
    const files = { "a.test.ts": `test("timer", () => { setInterval(() => {}, 1000); });` };
    assert.deepEqual(await failuresOf(files), [
      "o processo dos testes: saiu com 1: the tests ended and left something open",
    ]);
  });

  await test("an empty list", async () => {
    const { failures } = await verdict({});
    assert.equal(failures.length, 1);
    assert.match(failures[0]?.reason ?? "", /^saiu com 1: .*no test file/s);
  });

  await test("a file without any test, even with an empty describe", async () => {
    const files = { "a.test.ts": `describe("empty", () => {});`, "b.test.ts": passes };
    assert.deepEqual(await failuresOf(files), ["a.test.ts: nenhum teste no arquivo"]);
  });

  await test("skip, todo and expectFailure reach the judgement", async () => {
    const files = {
      "a.test.ts": `
        test("skip", { skip: "later" }, () => {});
        test("todo", { todo: true }, () => {});
        describe.todo("group");
        test("expected", { expectFailure: true }, () => { throw new Error("boom"); });
        test("contract", { skip: "contract: no queue" }, () => {});`,
    };
    assert.deepEqual(await failuresOf(files), [
      "a.test.ts > skip: skip sem um motivo aceito: later",
      "a.test.ts > todo: marcado com todo",
      "a.test.ts > group: marcado com todo",
      "a.test.ts > expected: marcado com expectFailure",
    ]);
  });
});
