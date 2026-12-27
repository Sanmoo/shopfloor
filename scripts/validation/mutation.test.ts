import assert from "node:assert/strict";
import { join } from "node:path";
import { describe, test } from "node:test";
import { mutate, targetsOf } from "./mutation.ts";
import { runProgram } from "./run-program.ts";
import { temporaryRepository } from "./temporary-repository.ts";

/** Stryker takes longer than the limit of a common test. */
const slow = { timeout: 60_000 };

const quota = "packages/cli/src/quota.ts";
const quotaTest = "packages/cli/test/quota.test.ts";
const manifest = { "packages/cli/package.json": '{ "name": "@factory/cli", "type": "module" }\n' };
const low = "export const isLow = (left: number) => left < 3;\n";
const high = "export const isHigh = (left: number) => left > 9;\n";
const testOf = (...assertions: readonly string[]) => `import assert from "node:assert/strict";
import { test } from "node:test";
import * as quota from "../src/quota.ts";

await test("quota", () => {
${assertions.map((assertion) => `  assert.equal(${assertion});\n`).join("")}});
`;
/** Neither tells its comparison from the one that also takes the limit. */
const looseLow = ["quota.isLow(1), true", "quota.isLow(8), false"];
const looseHigh = ["quota.isHigh(20), true", "quota.isHigh(1), false"];

const change = { base: "origin/main" };

/** The result of the only part that there is to alter. */
async function mutateOnly(root: string, options: Parameters<typeof targetsOf>[0] = change) {
  const [target, ...others] = targetsOf(options, root);
  assert.ok(target);
  assert.deepEqual(others, []);
  const { mutants, failures } = await mutate(target, root);
  return {
    counts: mutants && [mutants.accused, mutants.broken, mutants.survivors.length],
    failures: failures.map(({ where, reason }) => `${where}: ${reason}`),
  };
}

await describe("what is altered", async () => {
  await test("a changed line, but not an old one, until a test accuses it", slow, async () => {
    const { root, git, write } = temporaryRepository({
      ...manifest,
      [quota]: low,
      [quotaTest]: testOf(...looseLow),
    });
    write(quota, `${low}${high}`);
    write(quotaTest, testOf(...looseLow, ...looseHigh));
    const before = git("status", "--porcelain", "--ignored", "--untracked-files=all");
    // The real command.
    const { stdout, exitCode } = await runProgram(
      process.execPath,
      [join(import.meta.dirname, "main.ts"), "mutation"],
      { cwd: root },
    );
    assert.equal(
      stdout,
      "cli: 4 acusados, 0 com erro ao rodar, 1 sobreviventes\n" +
        "- src/quota.ts:2: sobrevivente: `left > 9` virou `left >= 9`\n",
    );
    assert.equal(exitCode, 1);
    assert.equal(git("status", "--porcelain", "--ignored", "--untracked-files=all"), before);

    write(quotaTest, testOf(...looseLow, ...looseHigh, "quota.isHigh(9), false"));
    assert.deepEqual(await mutateOnly(root), { counts: [5, 0, 0], failures: [] });
  });

  await test("a whole part, when asked, and what a comment tells to ignore", slow, async () => {
    const { root } = temporaryRepository({
      ...manifest,
      [quota]: `${low}// Stryker disable next-line all: planted\n${high}`,
      [quotaTest]: testOf("quota.isLow(1), true", "quota.isLow(3), false"),
    });
    const { counts, failures } = await mutateOnly(root, { ...change, part: "cli" });
    assert.deepEqual(counts, [5, 0, 5]);
    for (const failure of failures) {
      assert.match(failure, /^src\/quota\.ts:3: sobrevivente, porque um comentário manda/);
    }
  });

  await test("only the lines of the change, and of the cases only the stand-in", () => {
    const { root, write } = temporaryRepository({ [quota]: low });
    write(quota, `${low}${high}`);
    write("packages/cli/src/new.ts", low);
    write("packages/queries/api-test/a.ts", `${low}export const aStandIn = () => 1;\n`);
    write("packages/queries/api-test/without-stand-in.ts", low);
    for (const file of [
      "packages/cli/src/api/slots.ts",
      "packages/cli/test/helper.ts",
      "packages/cli/src/main.go",
      "packages/shared/src/contract-cases/index.ts",
      "packages/assembly/src/program.ts",
      "scripts/person/main.ts",
    ]) {
      write(file, low);
    }
    const whole = Number.MAX_SAFE_INTEGER;
    assert.deepEqual(targetsOf(change, root), [
      { part: "cli", mutate: [`src/new.ts:1-${whole}`, "src/quota.ts:2-2"] },
      { part: "queries", mutate: [`api-test/a.ts:2-${whole}`] },
    ]);
  });
});

await describe("what stops it", async () => {
  await test("a part without tests", async () => {
    const { root, write } = temporaryRepository();
    write(quota, low);
    assert.deepEqual(await mutateOnly(root), { counts: null, failures: ["cli: sem testes"] });
  });

  await test("tests that already fail", async () => {
    const { root, write } = temporaryRepository(manifest);
    write(quota, low);
    write(quotaTest, testOf("quota.isLow(1), false"));
    const { counts, failures } = await mutateOnly(root);
    assert.equal(counts, null);
    assert.equal(failures[0], "cli: os testes já falhavam");
    assert.match(failures[1] ?? "", /^test\/quota\.test\.ts > quota: AssertionError/);
  });

  await test("a base or a part that is not there", () => {
    const { root } = temporaryRepository();
    assert.throws(() => targetsOf({ base: "other" }, root), /a base não existe.*: other/);
    assert.throws(
      () => targetsOf({ ...change, part: "payments" }, root),
      /a parte não existe: payments/,
    );
  });
});
