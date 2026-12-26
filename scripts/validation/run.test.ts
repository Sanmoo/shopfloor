import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { availableParallelism, tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { describe, test } from "node:test";
import { judge } from "./judge.ts";
import { createPrograms } from "./programs.ts";
import { runTests as run, type Mode, type TestGroup } from "./run.ts";

const temporary = mkdtempSync(join(tmpdir(), "run-"));
// Not an `after` hook: outside a group, Node runs it between two awaited groups.
process.on("exit", () => rmSync(temporary, { recursive: true }));

async function runTests(groups: readonly TestGroup[], mode: Mode) {
  using programs = createPrograms();
  return await run(groups, mode, programs);
}

type Files = Readonly<Record<string, string>>;

function folderWith(files: Files): string {
  const root = mkdtempSync(join(temporary, "part-"));
  for (const [name, text] of Object.entries(files)) {
    writeFileSync(join(root, name), `import { before, describe, test } from "node:test";\n${text}`);
  }
  return root;
}

/** Runs the test files as one part, and judges. */
async function verdict(files: Files, mode: Mode = "ci", expected?: readonly string[]) {
  const names = expected ?? Object.keys(files).filter((name) => name.endsWith(".test.ts"));
  const results = await runTests([{ name: "part", root: folderWith(files), files: names }], mode);
  return { results, failures: judge(results, names, mode) };
}

/** The failures, each with only the first line of its reason. */
async function failuresOf(...args: Parameters<typeof verdict>) {
  const { failures } = await verdict(...args);
  return failures.map(({ where, reason }) => `${where}: ${reason.split("\n")[0]}`);
}

const passes = `test("passes", () => {});`;

await describe("entry point", { concurrency: true }, async () => {
  await test("files that pass are approved, each test with its file", async () => {
    const { results, failures } = await verdict({
      "a.test.ts": `${passes} describe("in", () => { test("deep", () => {}); });`,
      "b.test.ts": passes,
    });
    assert.deepEqual(failures, []);
    const times = results.flatMap((result) => result.times);
    assert.deepEqual(
      times.map(({ file, milliseconds }) => [file, milliseconds > 0]),
      [
        ["a.test.ts", true],
        ["b.test.ts", true],
      ],
    );
    assert.deepEqual(results, [
      {
        name: "part",
        files: ["a.test.ts", "b.test.ts"],
        lines: [
          { file: "a.test.ts", name: "passes", result: "pass" },
          { file: "a.test.ts", name: "in > deep", result: "pass" },
          { file: "b.test.ts", name: "passes", result: "pass" },
        ],
        times,
        exitCode: 0,
        stderr: "",
      },
    ]);
  });

  await test("a test that a common file declares belongs to the file that called it", async () => {
    const { results } = await verdict({
      "a.test.ts": `import { cases } from "./cases.ts"; cases();`,
      "cases.ts": `export const cases = () => { test("case", () => {}); };`,
    });
    assert.deepEqual(results[0]?.lines, [{ file: "a.test.ts", name: "case", result: "pass" }]);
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
    const [failure, ...others] = await failuresOf({}, "ci", ["absent.test.ts"]);
    assert.match(failure ?? "", /^absent\.test\.ts: .*Cannot find module/);
    assert.deepEqual(others, []);
  });

  await test("process.exit(0) in the middle", async () => {
    const files = { "a.test.ts": `test("exits", () => { process.exit(0); }); ${passes}` };
    assert.deepEqual(await failuresOf(files), [
      "part: o processo saiu com 1: the process ended before the tests did",
      "a.test.ts: devia rodar e não deixou resultado",
    ]);
  });

  await test("an error after the end: every line passed, and only the exit code accuses", async () => {
    const { results, failures } = await verdict({
      "a.test.ts": `test("late", () => { setTimeout(() => { throw new Error("boom"); }, 100); });`,
    });
    assert.deepEqual(results[0]?.lines, [{ file: "a.test.ts", name: "late", result: "pass" }]);
    assert.equal(failures.length, 1);
    assert.match(
      failures[0]?.reason ?? "",
      /^o processo saiu com 1: .*"late".* after the test ended.*Error: boom/,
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
      "part: o processo saiu com 1: the tests ended and left something open",
    ]);
  });

  await test("an empty list", async () => {
    const { failures } = await verdict({});
    assert.equal(failures.length, 1);
    assert.match(failures[0]?.reason ?? "", /^o processo saiu com 1: .*no test file/s);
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

  await test("needs in a describe: every test inside counts as not run", async () => {
    const machineNeeds = pathToFileURL(
      join(import.meta.dirname, "../../src/shared/machine-needs/index.ts"),
    ).href;
    const files = {
      "a.test.ts": `
        import { needs } from "${machineNeeds}";
        process.env.PATH = "/nonexistent";
        describe("sandbox", needs("bubblewrap", "user-namespaces"), () => {
          test("one", () => { throw new Error("it ran"); });
          test("two", () => { throw new Error("it ran"); });
        });`,
    };
    const { results, failures } = await verdict(files);
    assert.deepEqual(failures, []);
    // Node does not even declare what is inside a skipped describe: its line speaks for all.
    assert.deepEqual(results[0]?.lines, [
      {
        file: "a.test.ts",
        name: "sandbox",
        result: "pass",
        skip: "missing: bubblewrap, user-namespaces",
      },
    ]);
    assert.deepEqual(await failuresOf(files, "full"), [
      "a.test.ts > sandbox: não rodou: falta bubblewrap, user-namespaces",
    ]);
  });
});

await describe("processes", async () => {
  await test("a part with a failure does not stop the other, and both are in the result", async () => {
    const root = folderWith({
      "bad.test.ts": `test("bad", () => { throw new Error("boom"); });`,
      "good.test.ts": passes,
    });
    const results = await runTests(
      [
        { name: "steering", root, files: ["bad.test.ts"] },
        { name: "resources", root, files: ["good.test.ts"] },
      ],
      "ci",
    );
    assert.deepEqual(
      results.map(({ name, exitCode, lines }) => [name, exitCode, lines[0]?.result]),
      [
        ["steering", 1, "fail"],
        ["resources", 0, "pass"],
      ],
    );
    assert.deepEqual(
      judge(results, ["bad.test.ts", "good.test.ts"], "ci").map(({ where }) => where),
      ["bad.test.ts > bad"],
    );
  });

  await test("in the full mode, each file has its own process", async () => {
    const pid = `test(String(process.pid), () => {});`;
    const files = { "a.test.ts": pid, "b.test.ts": pid };
    const pids = async (mode: Mode) => {
      const { results } = await verdict(files, mode);
      return new Set(results.flatMap(({ lines }) => lines.map(({ name }) => name))).size;
    };
    assert.equal(await pids("ci"), 1);
    assert.equal(await pids("full"), 2);
  });

  await test("processes run in parallel, at most one per CPU", async () => {
    const cpus = availableParallelism();
    const root = folderWith({
      "a.test.ts": `
        import { appendFileSync, readFileSync } from "node:fs";
        import { setTimeout } from "node:timers/promises";
        test("meets another", async () => {
          appendFileSync("log", "+");
          while (readFileSync("log", "utf8").split("+").length <= ${Math.min(cpus, 2)}) await setTimeout(10);
          await setTimeout(300);
          appendFileSync("log", "-");
        });`,
    });
    const many = Array.from({ length: cpus + 2 }, (_, index) => ({
      name: `part ${index}`,
      root,
      files: ["a.test.ts"],
    }));
    const results = await runTests(many, "ci");
    assert.deepEqual(judge(results, ["a.test.ts"], "ci"), []);
    let running = 0;
    const counts = readFileSync(join(root, "log"), "utf8")
      .split("")
      .map((mark) => (running += mark === "+" ? 1 : -1));
    assert.ok(Math.max(...counts) <= cpus, `${Math.max(...counts)} at once, with ${cpus} CPUs`);
  });
});
