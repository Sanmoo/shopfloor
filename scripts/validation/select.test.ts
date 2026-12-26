import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  appendFileSync,
  cpSync,
  mkdirSync,
  mkdtempSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, test } from "node:test";
import { selectParts, type Reached, type Selection } from "./select.ts";

const base = "origin/main";
const folders: string[] = [];
after(() => {
  for (const folder of folders) rmSync(folder, { recursive: true });
});

/** A copy of the example tree, committed as `origin/main`. It has no remote, so nothing can be fetched. */
function repository() {
  const root = mkdtempSync(join(tmpdir(), "select-"));
  folders.push(root);
  cpSync(join(import.meta.dirname, "example"), root, { recursive: true });
  const git = (...args: string[]) =>
    execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.invalid", ...args], {
      cwd: root,
      encoding: "utf8",
    }).trim();
  const commit = () => {
    git("add", "--all");
    git("commit", "--quiet", "--no-gpg-sign", "--message", "x");
  };
  /** Appends a blank line, which creates the file when it is not there. */
  const change = (...files: string[]) => {
    for (const file of files) {
      mkdirSync(dirname(join(root, file)), { recursive: true });
      appendFileSync(join(root, file), "\n");
    }
  };
  git("init", "--quiet", "--initial-branch=main");
  commit();
  git("update-ref", "refs/remotes/origin/main", "HEAD");
  return { root, git, commit, change, select: (from = base) => selectParts(from, root) };
}

const modules = [
  "administration",
  "definition",
  "engineering",
  "execution",
  "experimentation",
  "resources",
  "retrospective",
  "steering",
];
const everyPart = [...modules, "assembly", "cli", "queries", "shared"].toSorted();
const none = { suite: "none", files: [] };
const nothing = {
  architecture: false,
  plantedViolations: false,
  tooling: false,
  go: false,
  full: [],
};
const A = { ...nothing, architecture: true };
const everyCheck = { ...A, plantedViolations: true, tooling: true, go: true };

const names = (reached: readonly Reached[]) => reached.map(({ part }) => part);
const sets = (selection: Selection) => ({
  typesAndLint: names(selection.typesAndLint),
  tests: names(selection.tests),
  assemblyTests: selection.assemblyTests,
  checks: selection.checks,
  class: selection.class?.name ?? null,
});
const everything = {
  typesAndLint: everyPart,
  tests: everyPart.filter((part) => part !== "assembly"),
  assemblyTests: { suite: "all", files: [] },
  checks: everyCheck,
  class: "cross-cutting",
};

type Row = { change: string; files: string[]; expected: object };
const rows: Row[] = [
  {
    change: "the query that counts slots",
    files: ["src/resources/adapters/slot-store.ts"],
    expected: {
      typesAndLint: ["assembly", "resources"],
      tests: ["resources"],
      assemblyTests: none,
      checks: A,
      class: "internal",
    },
  },
  {
    change: "one more dependency in a module.ts, with the adjustment in the assembly",
    files: ["src/steering/module.ts", "src/assembly/program.ts"],
    expected: {
      typesAndLint: ["assembly", "steering"],
      tests: ["steering"],
      assemblyTests: { suite: "all", files: [] },
      checks: A,
      class: "cross-cutting",
    },
  },
  {
    change: "the domain of two modules",
    files: ["src/resources/domain/slot-limit.ts", "src/steering/domain/admission.ts"],
    expected: {
      typesAndLint: ["assembly", "resources", "steering"],
      tests: ["resources", "steering"],
      assemblyTests: none,
      checks: A,
      class: "internal",
    },
  },
  {
    change: "an answer of slots gets another name",
    files: [
      "src/resources/api/slots.ts",
      "src/resources/api-test/slots.ts",
      "src/resources/application/request-slot.ts",
      "src/steering/application/admit-ticket.ts",
    ],
    expected: {
      typesAndLint: ["assembly", "resources", "retrospective", "steering"],
      tests: ["resources", "retrospective", "steering"],
      assemblyTests: { suite: "main", files: [] },
      checks: A,
      class: "contract",
    },
  },
  {
    change: "a comment in the slots contract",
    files: ["src/resources/api/slots.ts"],
    expected: {
      typesAndLint: ["assembly", "resources", "retrospective", "steering"],
      tests: ["resources"],
      assemblyTests: { suite: "main", files: [] },
      checks: A,
      class: "contract",
    },
  },
  {
    change: "the doubles of a module",
    files: ["src/resources/test/doubles/slot-store.ts"],
    expected: {
      typesAndLint: ["assembly", "resources"],
      tests: ["resources"],
      assemblyTests: { suite: "main", files: [] },
      checks: A,
      class: "contract",
    },
  },
  {
    change: "a shared mechanism",
    files: ["src/shared/sqlite/index.ts"],
    expected: {
      typesAndLint: [...modules, "assembly", "shared"].toSorted(),
      tests: [...modules, "shared"].toSorted(),
      assemblyTests: { suite: "all", files: [] },
      checks: { ...A, plantedViolations: true },
      class: "cross-cutting",
    },
  },
  {
    change: "a rule and a new scenario",
    files: ["src/steering/domain/admission.ts", "src/assembly/test/queued.feature"],
    expected: {
      typesAndLint: ["assembly", "steering"],
      tests: ["steering"],
      assemblyTests: { suite: "none", files: ["src/assembly/test/queued.feature"] },
      checks: A,
      class: "internal",
    },
  },
  {
    change: "the Go program",
    files: ["src/resources/adapters/sandbox-program/main.go"],
    expected: {
      typesAndLint: ["assembly", "resources"],
      tests: ["resources"],
      assemblyTests: none,
      checks: { ...A, go: true },
      class: "internal",
    },
  },
  {
    change: "a test that only the full validation runs",
    files: ["src/execution/test/full/many-attempts.test.ts"],
    expected: {
      typesAndLint: ["assembly", "execution"],
      tests: ["execution"],
      assemblyTests: none,
      checks: { ...A, full: ["execution"] },
      class: "internal",
    },
  },
  {
    change: "a skill of the model Definition",
    files: ["model-definition/skills/review/SKILL.md"],
    expected: {
      typesAndLint: [],
      tests: [],
      assemblyTests: { suite: "all", files: [] },
      checks: A,
      class: "cross-cutting",
    },
  },
  { change: "the linter configuration", files: [".oxlintrc.json"], expected: everything },
  {
    change: "a new version of TypeScript",
    files: ["package.json", "package-lock.json"],
    expected: everything,
  },
  {
    change: "a glossary and an ADR",
    files: ["src/resources/GLOSSARY.md", "docs/adr/0001-first.md"],
    expected: {
      typesAndLint: [],
      tests: [],
      assemblyTests: none,
      checks: nothing,
      class: null,
    },
  },
  {
    change: "a guide that a test reads",
    files: ["docs/guides/installation.md"],
    expected: {
      typesAndLint: [],
      tests: [],
      assemblyTests: { suite: "none", files: ["src/assembly/test/installation-guide.test.ts"] },
      checks: nothing,
      class: null,
    },
  },
];

for (const { change, files, expected } of rows) {
  await test(`expected set: ${change}`, () => {
    const example = repository();
    example.change(...files);
    assert.deepEqual(sets(example.select()), expected);
  });
}

await test("each part comes with the file that reached it, and the class with the file that set it", () => {
  const example = repository();
  example.change("src/steering/domain/admission.ts", "src/resources/api/slots.ts", "README.md");
  assert.deepEqual(example.select(), {
    everything: null,
    changedFiles: ["README.md", "src/resources/api/slots.ts", "src/steering/domain/admission.ts"],
    changedParts: ["resources", "steering"],
    typesAndLint: [
      { part: "assembly", file: "src/resources/api/slots.ts" },
      { part: "resources", file: "src/resources/api/slots.ts" },
      { part: "retrospective", file: "src/resources/api/slots.ts" },
      { part: "steering", file: "src/resources/api/slots.ts" },
    ],
    tests: [
      { part: "resources", file: "src/resources/api/slots.ts" },
      { part: "steering", file: "src/steering/domain/admission.ts" },
    ],
    assemblyTests: { suite: "main", files: [] },
    checks: A,
    class: { name: "contract", file: "src/resources/api/slots.ts" },
  });
});

await test("documentation is not a changed file of its part", () => {
  const example = repository();
  example.change("src/resources/GLOSSARY.md", "src/steering/AGENTS.md", "src/cli/command.ts");
  assert.deepEqual(example.select().changedParts, ["cli"]);
});

await test("a scenario alone is a cross-cutting change that runs only its file", () => {
  const example = repository();
  const file = "src/assembly/test/queued.feature";
  example.change(file, "docs/adr/0001-first.md");
  const selection = example.select();
  assert.deepEqual(names(selection.typesAndLint), ["assembly"]);
  assert.deepEqual(selection.assemblyTests, { suite: "none", files: [file] });
  assert.deepEqual(selection.class, { name: "cross-cutting", file });
});

await test("a deleted test of the assembly is not a file to run", () => {
  const example = repository();
  rmSync(join(example.root, "src/assembly/test/program.test.ts"));
  assert.deepEqual(example.select().assemblyTests, none);
});

await test("the steps and support of the scenarios run every test of the assembly", () => {
  const example = repository();
  example.change("src/assembly/test/steps.ts");
  assert.deepEqual(example.select().assemblyTests, { suite: "all", files: [] });
});

await test("a contract change and a new scenario add up", () => {
  const example = repository();
  const file = "src/assembly/test/queued.feature";
  example.change("src/resources/api/slots.ts", file);
  assert.deepEqual(example.select().assemblyTests, { suite: "main", files: [file] });
});

await test("a guide that no test reads yet runs nothing", () => {
  const example = repository();
  rmSync(join(example.root, "src/assembly/test/installation-guide.test.ts"));
  example.commit();
  example.git("update-ref", "refs/remotes/origin/main", "HEAD");
  example.change("docs/guides/installation.md");
  assert.deepEqual(example.select().assemblyTests, none);
});

for (const file of ["src/payments/pay.ts", "src/loose.ts", "scripts/a.ts", "LICENSE"]) {
  await test(`everything runs, with the file as the reason: ${file}`, () => {
    const example = repository();
    example.change(file);
    const selection = example.select();
    assert.deepEqual(sets(selection), everything);
    assert.deepEqual(selection.everything, { reason: "file", file });
  });
}

await test("everything does not include test/full/, unless it also changed", () => {
  const example = repository();
  example.change("package.json", "src/execution/test/full/many-attempts.test.ts");
  assert.deepEqual(example.select().checks, { ...everyCheck, full: ["execution"] });
});

await test("an edit without commit and a new file reach their parts", () => {
  const example = repository();
  example.change("src/resources/adapters/slot-store.ts", "src/steering/domain/new.ts");
  assert.deepEqual(names(example.select().tests), ["resources", "steering"]);
});

await test("commits, staged edits and names with accents and spaces count", () => {
  const example = repository();
  example.change("src/cli/command.ts");
  example.commit();
  example.change("src/queries/overview.ts");
  example.git("add", "--all");
  example.change("src/steering/domain/visão geral.ts");
  assert.deepEqual(example.select().changedFiles, [
    "src/cli/command.ts",
    "src/queries/overview.ts",
    "src/steering/domain/visão geral.ts",
  ]);
});

await test("a file that Git ignores does not count", () => {
  const example = repository();
  example.change("src/steering/domain/new.ts", "src/resources/tsconfig.tsbuildinfo");
  writeFileSync(join(example.root, ".git/info/exclude"), "*.tsbuildinfo\n");
  assert.deepEqual(example.select().changedFiles, ["src/steering/domain/new.ts"]);
});

await test("a renamed file counts by both paths", () => {
  const example = repository();
  writeFileSync(join(example.root, "src/resources/domain/a.ts"), "export const a = 1;\n");
  example.commit();
  example.git("update-ref", "refs/remotes/origin/main", "HEAD");
  renameSync(
    join(example.root, "src/resources/domain/a.ts"),
    join(example.root, "src/steering/domain/a.ts"),
  );
  assert.deepEqual(names(example.select().tests), ["resources", "steering"]);
  example.commit();
  assert.deepEqual(names(example.select().tests), ["resources", "steering"]);
});

await test("a deleted contract reaches who lists it", () => {
  const example = repository();
  rmSync(join(example.root, "src/resources/api/slots.ts"));
  assert.deepEqual(names(example.select().typesAndLint), [
    "assembly",
    "resources",
    "retrospective",
    "steering",
  ]);
});

await test("with the lower branch as the base, only the difference to it counts", () => {
  const example = repository();
  example.git("switch", "--quiet", "--create", "lower");
  example.change("src/resources/domain/slot-limit.ts");
  example.commit();
  example.git("switch", "--quiet", "--create", "upper");
  example.change("src/steering/domain/admission.ts");
  example.commit();
  assert.deepEqual(example.select("lower").changedFiles, ["src/steering/domain/admission.ts"]);
});

await test("what the base gained after the branch started does not count", () => {
  const example = repository();
  example.git("switch", "--quiet", "--create", "branch");
  example.git("switch", "--quiet", "main");
  example.change("src/resources/domain/slot-limit.ts");
  example.commit();
  example.git("switch", "--quiet", "branch");
  example.change("src/steering/domain/admission.ts");
  assert.deepEqual(example.select("main").changedFiles, ["src/steering/domain/admission.ts"]);
});

await test("everything runs, with the reason, when the difference cannot be known", () => {
  const example = repository();
  example.git("branch", "unrelated", example.git("commit-tree", "HEAD^{tree}", "-m", "unrelated"));
  for (const [from, reason] of [
    ["origin/gone", "base not found"],
    ["unrelated", "no common history"],
    [base, "no difference"],
  ] as const) {
    const selection = example.select(from);
    assert.deepEqual(sets(selection), everything);
    assert.deepEqual(selection.everything, { reason });
    assert.deepEqual(selection.class, { name: "cross-cutting", file: null });
    assert.deepEqual(selection.typesAndLint[0], { part: "administration", file: null });
  }
});

for (const [problem, content] of [
  ["invalid JSON", "{"],
  ["no include", '{ "extends": "../../tsconfig.base.json" }'],
  ["an include that is not a list of texts", '{ "include": [1] }'],
  ["no object", "null"],
] as const) {
  await test(`a permission list with ${problem} fails, and the error names the file`, () => {
    const example = repository();
    writeFileSync(join(example.root, "src/steering/tsconfig.json"), content);
    assert.throws(() => example.select(), /src\/steering\/tsconfig\.json/);
  });
}
