import assert from "node:assert/strict";
import { test } from "node:test";
import { temporaryRepository } from "@factory/validation/temporary-repository";
import { checkPlanted } from "./planted-violations.ts";

const folder = "test/architecture/violations";

/** Reading the types of Node and of the newest language takes most of the time of the compiler, and no case here uses them. */
const smallBase = `${JSON.stringify({
  compilerOptions: { strict: true, composite: true, noEmit: true, lib: ["es5"], types: [] },
})}\n`;

/** The failures of the check, with only these files in the set. */
function check(violations: Readonly<Record<string, string>>, linterConfiguration?: string) {
  const { root, write } = temporaryRepository();
  write("tsconfig.base.json", smallBase);
  if (linterConfiguration) write(".oxlintrc.json", linterConfiguration);
  for (const [file, text] of Object.entries(violations)) write(`${folder}/${file}`, text);
  return checkPlanted(root);
}

const tsconfig = '{ "extends": "../../tsconfig.base.json", "include": ["."] }\n';
/** The two files of a part that no limit refuses. */
const cli = (place: string) => ({
  [`${place}/packages/cli/tsconfig.json`]: tsconfig,
  [`${place}/packages/cli/package.json`]: JSON.stringify({
    name: "@factory/cli",
    version: "0.0.0",
    private: true,
    type: "module",
    scripts: {
      types: "tsc -p . --pretty false",
      test: "node ../../scripts/validation/test-package.ts",
    },
    dependencies: { "@factory/shared": "*" },
  }),
});
/** The compiler does not take it, and nobody else cares. */
const wrongType = 'export const wrong: number = "text";\n';
const looseFile = { "architecture/parts/loose-file/a/packages/loose.ts": "export const a = 1;\n" };

await test("a violation passes when its piece accuses it with its rule", async () => {
  const failures = await check({
    ...looseFile,
    "tsc/TS2322/a/packages/cli/tsconfig.json": tsconfig,
    "tsc/TS2322/a/packages/cli/src/a.ts": wrongType,
    "oxlint/eslint/no-debugger/a/packages/cli/tsconfig.json": tsconfig,
    "oxlint/eslint/no-debugger/a/packages/cli/src/a.ts": "debugger;\n",
  });
  assert.deepEqual(failures, []);
});

await test("a violation that only another piece, or another rule, accuses fails", async () => {
  const failures = await check({
    "oxlint/typescript/no-floating-promises/a/packages/cli/tsconfig.json": tsconfig,
    "oxlint/typescript/no-floating-promises/a/packages/cli/src/a.ts": wrongType,
    "tsc/TS6307/a/packages/cli/tsconfig.json": tsconfig,
    "tsc/TS6307/a/packages/cli/src/a.ts": wrongType,
  });
  assert.deepEqual(failures.map(({ where }) => where).toSorted(), [
    `${folder}/oxlint/typescript/no-floating-promises/a`,
    `${folder}/tsc/TS6307/a`,
  ]);
  const reasons = failures.map(({ reason }) => reason).join("\n");
  assert.match(reasons, /oxlint não acusou typescript\/no-floating-promises\. O que acusou: nada/);
  assert.match(reasons, /tsc não acusou TS6307\. O que acusou:\nTS2322: packages\/cli\/src\/a\.ts/);
});

await test("the linter sees many at once, and each one answers only for its own files", async () => {
  const debug = "oxlint/eslint/no-debugger";
  const failures = await check({
    ...cli("modules"),
    "modules/packages/cli/src/base.ts": "export const base = 1;\n",
    [`${debug}/accused/packages/cli/src/a.ts`]: "debugger;\n",
    [`${debug}/clean/packages/cli/src/b.ts`]: "export const b = 1;\n",
    [`${debug}/clean-in-the-same-file/packages/cli/src/a.ts`]: "export const a = 1;\n",
    [`${debug}/over-a-module/packages/cli/src/base.ts`]: "debugger;\n",
  });
  assert.deepEqual(failures.map(({ where }) => where).toSorted(), [
    `${folder}/${debug}/clean`,
    `${folder}/${debug}/clean-in-the-same-file`,
  ]);
  for (const { reason } of failures) assert.match(reason, /O que acusou: nada/);
});

await test("a linter that does not run says why", async () => {
  const violation = { "oxlint/eslint/no-debugger/a/packages/cli/src/a.ts": "debugger;\n" };
  await assert.rejects(
    check(violation, '{ "rules": { "eslint/nope-nope": "error" } }\n'),
    /oxlint: .*Rule 'nope-nope' not found/s,
  );
});

await test("a set without a violation fails, even with allowed cases", async () => {
  for (const files of [
    {},
    { "allowed/a/packages/shared/src/a/index.ts": "export const a = 1;\n" },
  ]) {
    assert.deepEqual(await check(files), [
      { where: `${folder}/`, reason: "o conjunto de violações plantadas está vazio" },
    ]);
  }
});

await test("a folder of a piece that does not exist fails", async () => {
  const [failure, ...others] = await check({ "eslint/no-undef/a/packages/cli/src/a.ts": "" });
  assert.deepEqual(others, []);
  assert.match(failure?.reason ?? "", /nenhuma peça se chama eslint/);
});

await test("an allowed case that is accused fails, whoever accuses it", async () => {
  const failures = await check({
    ...looseFile,
    "allowed/loose/packages/loose.ts": "export const a = 1;\n",
    ...cli("allowed/type"),
    "allowed/type/packages/cli/src/a.ts": wrongType,
  });
  assert.deepEqual(failures.map(({ where }) => where).toSorted(), [
    `${folder}/allowed/loose`,
    `${folder}/allowed/type`,
  ]);
});

await test("a case allowed by one piece is only shown to that piece", async () => {
  const failures = await check({
    ...looseFile,
    "allowed-by-oxlint/type/packages/cli/tsconfig.json": tsconfig,
    "allowed-by-oxlint/type/packages/cli/src/a.ts": wrongType,
    "allowed-by-oxlint/debugger/packages/cli/tsconfig.json": tsconfig,
    "allowed-by-oxlint/debugger/packages/cli/src/a.ts": "debugger;\n",
  });
  assert.deepEqual(
    failures.map(({ where }) => where),
    [`${folder}/allowed-by-oxlint/debugger`],
  );
});

await test("the modules below the violations cannot be accused", async () => {
  const failures = await check({
    ...looseFile,
    ...cli("modules"),
    "modules/packages/cli/src/a.ts": wrongType,
  });
  assert.deepEqual(
    failures.map(({ where }) => where),
    [`${folder}/modules`],
  );
});
