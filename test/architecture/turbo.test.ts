import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { appendFileSync, cpSync, mkdirSync, readFileSync, renameSync, rmSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { temporaryRepository } from "@factory/validation/temporary-repository";

const realRoot = resolve(import.meta.dirname, "../..");

/** The parts below the violations, with the real `turbo.json` and the real packages of the tools. */
function smallRepository() {
  const dependencies = { "@factory/shared": "*", "@factory/steering": "*" };
  const scripts = { types: "tsc", test: "node" };
  const repository = temporaryRepository({
    // It only uses `resources` through `steering`.
    "packages/cli/package.json": JSON.stringify({ name: "@factory/cli", dependencies, scripts }),
    "packages/resources/GLOSSARY.md": "",
    "packages/assembly/test/doubles/model.ts": "",
    "model-definition/skills/review.md": "",
    "docs/guides/installation.md": "",
    ".github/workflows/ci.yml": "",
    "scripts/validation/judge.ts": "",
    "scripts/validation/judge.test.ts": "",
    "test/architecture/limits.ts": "",
  });
  const { root, git, commit, write } = repository;
  cpSync(join(import.meta.dirname, "violations/modules"), root, { recursive: true });
  for (const file of [
    "turbo.json",
    "package-lock.json",
    ".npmrc",
    "mise.toml",
    "scripts/validation/package.json",
    "test/architecture/package.json",
  ]) {
    mkdirSync(dirname(join(root, file)), { recursive: true });
    cpSync(join(realRoot, file), join(root, file));
  }
  // The violations run over the real one, when it exists.
  const file = "test/architecture/package.json";
  const manifest = JSON.parse(readFileSync(join(root, file), "utf8"));
  manifest.devDependencies["@factory/shared"] = "*";
  write(file, JSON.stringify(manifest));
  commit();
  git("update-ref", "refs/remotes/origin/main", "HEAD");
  return repository;
}

type Task = {
  readonly task: string;
  readonly package: string;
  readonly command: string;
  readonly hash: string;
  readonly resolvedTaskDefinition: { readonly cache: boolean };
};

/** What Turborepo would run, without the checks of the whole repository, except for one. */
function dryRun(root: string, base = "origin/main"): readonly Task[] {
  const { stdout, stderr } = spawnSync(
    join(realRoot, "node_modules/.bin/turbo"),
    ["run", "types", "test", "violations", "test:main", "links", "--affected", "--dry=json"],
    { cwd: root, encoding: "utf8", env: { PATH: process.env["PATH"], TURBO_SCM_BASE: base } },
  );
  if (!stdout.startsWith("{")) throw new Error(`${stdout}${stderr}`);
  const { tasks }: { tasks: readonly Task[] } = JSON.parse(stdout);
  // The ones without a script only carry the change.
  return tasks.filter(({ command }) => command !== "<NONEXISTENT>");
}

/** As `<task>: <packages>`. */
function namesOf(tasks: readonly Task[]): readonly string[] {
  const groups = Object.entries(Object.groupBy(tasks, ({ task }) => task));
  return groups
    .map(([task, found = []]) => {
      const names = found.map((one) => one.package.replace("@factory/", ""));
      return `${task}: ${names.toSorted().join(" ")}`;
    })
    .toSorted();
}

const everyPackage = "architecture assembly cli engineering resources shared steering validation";
const everything = [
  `types: ${everyPackage}`,
  `test: ${everyPackage}`,
  "violations: architecture",
  "test:main: assembly",
];
const everyPart = "architecture assembly cli engineering resources shared steering";

const rows: readonly [change: string, file: string, expected: readonly string[]][] = [
  [
    "the inside of a part",
    "packages/resources/src/domain/slot.ts",
    ["types: assembly resources", "test: resources"],
  ],
  [
    "the `api/` of a part",
    "packages/resources/src/api/slots.ts",
    ["types: assembly resources steering", "test: resources", "test:main: assembly"],
  ],
  [
    "the `api-test/` of a part",
    "packages/resources/api-test/slots.ts",
    // The assembly runs every scenario, the main ones included.
    ["types: assembly resources steering", "test: assembly resources steering"],
  ],
  [
    "the doubles of a part",
    "packages/resources/test/doubles/slot-store.ts",
    ["types: assembly resources", "test: resources", "test:main: assembly"],
  ],
  [
    "a test of a part",
    "packages/resources/test/e2e/slots.test.ts",
    ["types: resources", "test: resources"],
  ],
  [
    "a shared mechanism",
    "packages/shared/src/contract-cases/index.ts",
    [
      `types: ${everyPart}`,
      `test: ${everyPart}`,
      "violations: architecture",
      "test:main: assembly",
    ],
  ],
  ["the assembly", "packages/assembly/src/program.ts", ["types: assembly", "test: assembly"]],
  ["the model Definition", "model-definition/skills/review.md", ["test: assembly"]],
  [
    "what judges the tests",
    "scripts/validation/judge.ts",
    ["types: architecture validation", `test: ${everyPackage}`, "violations: architecture"],
  ],
  [
    "a test of the validation",
    "scripts/validation/judge.test.ts",
    ["types: validation", "test: validation"],
  ],
  [
    "the architecture test",
    "test/architecture/limits.ts",
    ["types: architecture", "test: architecture", "violations: architecture"],
  ],
  ...[
    "package-lock.json",
    ".npmrc",
    ".gitignore",
    "mise.toml",
    "tsconfig.base.json",
    ".oxlintrc.json",
    "turbo.json",
    "package.json",
    ".github/workflows/ci.yml",
  ].map((file) => [file, file, everything] as [string, string, readonly string[]]),
  ["a glossary", "packages/resources/GLOSSARY.md", []],
  ["a guide that a test reads", "docs/guides/installation.md", ["test: assembly"]],
  ["another document", "README.md", []],
];

const { root, git, commit, write } = smallRepository();
for (const [change, file, expected] of rows) {
  await test(`expected set: ${change}`, () => {
    git("reset", "--quiet", "--hard");
    git("clean", "--quiet", "-d", "--force");
    appendFileSync(join(root, file), "\n");
    assert.deepEqual(namesOf(dryRun(root)), ["links: //", ...expected].toSorted());
  });
}

await test("commits, new files, deleted files and the two places of a moved one count", () => {
  git("reset", "--quiet", "--hard");
  git("switch", "--quiet", "--create", "branch");
  write("packages/steering/src/domain/admission.ts", "");
  commit();
  rmSync(join(root, "packages/engineering/test/application/work-authorization.test.ts"));
  renameSync(
    join(root, "packages/resources/src/domain/slot.ts"),
    join(root, "packages/cli/slot.ts"),
  );
  assert.deepEqual(namesOf(dryRun(root)), [
    "links: //",
    "test: cli engineering resources steering",
    "types: assembly cli engineering resources steering",
  ]);
  // With the lower branch as the base, only what came after it.
  assert.deepEqual(namesOf(dryRun(root, "branch")), [
    "links: //",
    "test: cli engineering resources",
    "types: assembly cli engineering resources",
  ]);
});

/** Restores the repository, and changes a file that every task depends on. */
function changeEverything() {
  git("switch", "--quiet", "main");
  git("reset", "--quiet", "--hard", "origin/main");
  appendFileSync(join(root, "mise.toml"), "\n");
}

await test("the assembly runs the code of every part, which its hash does not have", () => {
  changeEverything();
  const never = dryRun(root).filter((task) => !task.resolvedTaskDefinition.cache);
  assert.deepEqual(namesOf(never), ["links: //", "test: assembly", "test:main: assembly"]);
});

await test("what passed with other libraries installed does not count", () => {
  changeEverything();
  rmSync(join(root, "node_modules"));
  const hashes = (installed: string) => {
    write("node_modules/.package-lock.json", installed);
    return dryRun(root).map(({ hash }) => hash);
  };
  const old = hashes("{}");
  assert.deepEqual(hashes("{}"), old);
  const other = hashes('{ "packages": {} }');
  assert.deepEqual(
    other.filter((hash) => old.includes(hash)),
    [],
  );
});
