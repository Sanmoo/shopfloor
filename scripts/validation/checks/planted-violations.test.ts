import assert from "node:assert/strict";
import { rmSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { exampleRepository } from "../example-repository.ts";
import { fakeClock } from "../fake-clock.ts";
import { validate } from "../validate.ts";
import { plantedViolations } from "./planted-violations.ts";

const folder = "test/architecture/violations";

/** Reading the types of Node and of the newest language takes most of the time of the compiler, and no case here uses them. */
const smallBase = `${JSON.stringify({
  compilerOptions: { strict: true, composite: true, noEmit: true, lib: ["es5"], types: [] },
})}\n`;

/** The failures of the check, with only these files in the set. */
async function check(violations: Readonly<Record<string, string>>, linterConfiguration?: string) {
  const example = exampleRepository();
  example.write("tsconfig.base.json", smallBase);
  if (linterConfiguration) example.write(".oxlintrc.json", linterConfiguration);
  rmSync(join(example.root, folder), { recursive: true, force: true });
  for (const [file, text] of Object.entries(violations)) example.write(`${folder}/${file}`, text);
  const { failures } = await validate({
    mode: "ci",
    base: "origin/main",
    root: example.root,
    checks: [plantedViolations],
    clock: fakeClock(),
  });
  return failures;
}

const tsconfig = '{ "extends": "../../tsconfig.base.json", "include": ["."] }\n';
/** The compiler does not take it, and nobody else cares. */
const wrongType = 'export const wrong: number = "text";\n';
const looseFile = { "architecture/parts/loose-file/a/src/loose.ts": "export const a = 1;\n" };

await test("a violation passes when its piece accuses it with its rule", async () => {
  const failures = await check({
    ...looseFile,
    "tsc/TS2322/a/src/cli/tsconfig.json": tsconfig,
    "tsc/TS2322/a/src/cli/a.ts": wrongType,
    "oxlint/eslint/no-debugger/a/src/cli/tsconfig.json": tsconfig,
    "oxlint/eslint/no-debugger/a/src/cli/a.ts": "debugger;\n",
  });
  assert.deepEqual(failures, []);
});

await test("a violation that only another piece, or another rule, accuses fails", async () => {
  const failures = await check({
    "oxlint/typescript/no-floating-promises/a/src/cli/tsconfig.json": tsconfig,
    "oxlint/typescript/no-floating-promises/a/src/cli/a.ts": wrongType,
    "tsc/TS6307/a/src/cli/tsconfig.json": tsconfig,
    "tsc/TS6307/a/src/cli/a.ts": wrongType,
  });
  assert.deepEqual(failures.map(({ where }) => where).toSorted(), [
    `${folder}/oxlint/typescript/no-floating-promises/a`,
    `${folder}/tsc/TS6307/a`,
  ]);
  const reasons = failures.map(({ reason }) => reason).join("\n");
  assert.match(reasons, /oxlint não acusou typescript\/no-floating-promises\. O que acusou: nada/);
  assert.match(reasons, /tsc não acusou TS6307\. O que acusou:\nTS2322: src\/cli\/a\.ts/);
});

await test("the linter sees many at once, and each one answers only for its own files", async () => {
  const debug = "oxlint/eslint/no-debugger";
  const failures = await check({
    "modules/src/cli/tsconfig.json": tsconfig,
    "modules/src/cli/base.ts": "export const base = 1;\n",
    [`${debug}/accused/src/cli/a.ts`]: "debugger;\n",
    [`${debug}/clean/src/cli/b.ts`]: "export const b = 1;\n",
    [`${debug}/clean-in-the-same-file/src/cli/a.ts`]: "export const a = 1;\n",
    [`${debug}/over-a-module/src/cli/base.ts`]: "debugger;\n",
  });
  assert.deepEqual(failures.map(({ where }) => where).toSorted(), [
    `${folder}/${debug}/clean`,
    `${folder}/${debug}/clean-in-the-same-file`,
  ]);
  for (const { reason } of failures) assert.match(reason, /O que acusou: nada/);
});

await test("a linter that does not run says why", async () => {
  const violation = { "oxlint/eslint/no-debugger/a/src/cli/a.ts": "debugger;\n" };
  const [failure] = await check(violation, '{ "rules": { "eslint/nope-nope": "error" } }\n');
  assert.match(failure?.reason ?? "", /oxlint: .*Rule 'nope-nope' not found/s);
});

await test("a set without a violation fails, even with allowed cases", async () => {
  for (const files of [{}, { "allowed/a/src/shared/a/index.ts": "export const a = 1;\n" }]) {
    assert.deepEqual(await check(files), [
      { where: `${folder}/`, reason: "o conjunto de violações plantadas está vazio" },
    ]);
  }
});

await test("a folder of a piece that does not exist fails", async () => {
  const [failure, ...others] = await check({ "eslint/no-undef/a/src/cli/a.ts": "" });
  assert.deepEqual(others, []);
  assert.match(failure?.reason ?? "", /nenhuma peça se chama eslint/);
});

await test("an allowed case that is accused fails, whoever accuses it", async () => {
  const failures = await check({
    ...looseFile,
    "allowed/loose/src/loose.ts": "export const a = 1;\n",
    "allowed/type/src/cli/tsconfig.json": tsconfig,
    "allowed/type/src/cli/a.ts": wrongType,
  });
  assert.deepEqual(failures.map(({ where }) => where).toSorted(), [
    `${folder}/allowed/loose`,
    `${folder}/allowed/type`,
  ]);
});

await test("a case allowed by one piece is only shown to that piece", async () => {
  const failures = await check({
    ...looseFile,
    "allowed-by-oxlint/type/src/cli/tsconfig.json": tsconfig,
    "allowed-by-oxlint/type/src/cli/a.ts": wrongType,
    "allowed-by-oxlint/debugger/src/cli/tsconfig.json": tsconfig,
    "allowed-by-oxlint/debugger/src/cli/a.ts": "debugger;\n",
  });
  assert.deepEqual(
    failures.map(({ where }) => where),
    [`${folder}/allowed-by-oxlint/debugger`],
  );
});

await test("the modules below the violations cannot be accused", async () => {
  const failures = await check({
    ...looseFile,
    "modules/src/cli/tsconfig.json": tsconfig,
    "modules/src/cli/a.ts": wrongType,
  });
  assert.deepEqual(
    failures.map(({ where }) => where),
    [`${folder}/modules`],
  );
});

await test("the set of the example tree runs when a mechanism changes, and not on an internal change", async () => {
  for (const [file, expected] of [
    ["src/shared/sqlite/note.ts", ["violações: architecture/parts/unknown-folder/payments"]],
    ["src/resources/domain/note.ts", []],
  ] as const) {
    const example = exampleRepository();
    example.change(file);
    const { results, failures } = await validate({
      mode: "ci",
      base: "origin/main",
      root: example.root,
      checks: [plantedViolations],
      clock: fakeClock(),
    });
    assert.deepEqual(failures, []);
    assert.deepEqual(
      results.map(({ job }) => job),
      expected,
    );
  }
});
