import assert from "node:assert/strict";
import { cpSync, mkdirSync, symlinkSync } from "node:fs";
import { join, resolve } from "node:path";
import { test } from "node:test";
import { runProgram } from "./run-program.ts";
import { temporaryRepository } from "./temporary-repository.ts";

const realRoot = resolve(import.meta.dirname, "../..");
/** A whole validation takes longer than the limit of a common test. */
const slow = { timeout: 60_000 };

const limit = "packages/cli/test/limit.test.ts";
const testOf = (assertion: string) => `import assert from "node:assert/strict";
import { test } from "node:test";
import { limit } from "../src/limit.ts";

await test("the limit", () => {
  assert.equal(${assertion});
});
`;

/** This repository, with one part, and with an architecture test that only says yes. */
function wholeRepository() {
  const scripts = {
    types: "tsc -p . --pretty false",
    test: "node ../../scripts/validation/test-package.ts",
  };
  const manifest = { name: "@factory/cli", version: "0.0.0", private: true, type: "module" };
  const repository = temporaryRepository({
    "packages/cli/package.json": `${JSON.stringify({ ...manifest, scripts }, null, 2)}\n`,
    "packages/cli/tsconfig.json":
      '{\n  "extends": "../../tsconfig.base.json",\n  "include": ["."]\n}\n',
    "packages/cli/src/limit.ts": "export const limit = 1;\n",
    [limit]: testOf("limit, 1"),
  });
  const { root, git, commit, write } = repository;
  for (const path of ["turbo.json", "package-lock.json", ".npmrc", "mise.toml"]) {
    cpSync(join(realRoot, path), join(root, path));
  }
  cpSync(import.meta.dirname, join(root, "scripts/validation"), {
    recursive: true,
    filter: (source) => !/\/(node_modules|\.turbo)$|\.tsbuildinfo$/.test(source),
  });
  symlinkSync(
    join(import.meta.dirname, "node_modules"),
    join(root, "scripts/validation/node_modules"),
  );
  write("test/architecture/package.json", '{\n  "name": "@factory/architecture"\n}\n');
  write("test/architecture/main.ts", "export {};\n");
  commit();
  git("update-ref", "refs/remotes/origin/main", "HEAD");
  return repository;
}

async function run(root: string, args: readonly string[], env: NodeJS.ProcessEnv = {}) {
  const { exitCode, stdout } = await runProgram(
    process.execPath,
    ["scripts/validation/main.ts", ...args],
    { cwd: root, env: { ...process.env, ...env } },
  );
  const [, failed = ""] = /^Failed: +(.*)$/m.exec(stdout) ?? [];
  const [, cached = ""] = /^Cached: +(\d+) cached/m.exec(stdout) ?? [];
  return { exitCode, stdout, failed: failed.split(", ").toSorted(), cached: Number(cached) };
}

await test("test:ci runs everything that it chose, and only shows what failed", slow, async () => {
  const { root, write, commit } = wholeRepository();
  write(limit, testOf("limit, 2"));
  write("README.md", "[none](none.md)\n");
  commit("mudança");
  const forgotten = { NODE_OPTIONS: "--test-skip-pattern=limit", TURBO_SCM_BASE: "HEAD" };
  const bad = await run(root, ["ci"], forgotten);
  assert.equal(bad.exitCode, 1);
  assert.deepEqual(bad.failed, ["//#commit-messages", "//#links", "@factory/cli#test"], bad.stdout);
  assert.match(bad.stdout, /test\/limit\.test\.ts > the limit: AssertionError/);
  assert.match(bad.stdout, /README\.md:1: o link aponta para none\.md, que não existe/);
  assert.doesNotMatch(bad.stdout, /tsc -p|oxfmt/);

  // With the lower branch as the base, its commit does not count.
  write(limit, testOf("limit, 1 + 0"));
  write("README.md", "# Example\n");
  const good = await run(root, ["ci", "--base=HEAD"]);
  assert.equal(good.exitCode, 0, good.stdout);
  assert.equal(good.cached, 0);
  // The types and the tests of the part. What looks at the whole repository runs again.
  assert.equal((await run(root, ["ci", "--base=HEAD"])).cached, 2);
});

await test("a wrong base, option or command does not run, and fails", slow, async () => {
  const { root, commit } = temporaryRepository();
  mkdirSync(join(root, "scripts"));
  symlinkSync(import.meta.dirname, join(root, "scripts/validation"));
  commit();
  for (const [args, reason] of [
    [["ci", "--base=gone"], /a base não existe neste repositório: gone/],
    [["ci", "--base=HEAD"], /nenhuma diferença para HEAD.* nada seria validado.*test:full/],
    [["ci", "--bases=x"], /Unknown option '--bases'/],
    [["full", "--base=x"], /Unknown option '--base'/],
    [["fast"], /comando desconhecido: fast/],
  ] as const) {
    const { exitCode, stdout } = await run(root, args);
    assert.equal(exitCode, 1);
    assert.match(stdout, reason);
  }
});
