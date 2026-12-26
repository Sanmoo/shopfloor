import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, test } from "node:test";
import { exampleRepository } from "./example-repository.ts";
import { fakeClock } from "./fake-clock.ts";
import { formatMutation, mutate } from "./mutation.ts";
import { createPrograms } from "./programs.ts";

type Example = ReturnType<typeof exampleRepository>;

/** The files that the command could leave: also the ones that Git ignores. */
const files = ({ git }: Example) =>
  git("status", "--porcelain", "--ignored", "--untracked-files=all");

/** The real command. */
async function run(example: Example, ...args: readonly string[]) {
  using programs = createPrograms();
  const before = files(example);
  const main = join(import.meta.dirname, "main.ts");
  // This test may itself run inside a test of Node.
  const env = { ...process.env, NODE_TEST_CONTEXT: undefined };
  const command = [main, "mutation", ...args];
  const output = await programs.run(process.execPath, command, { cwd: example.root, env });
  assert.equal(output.stderr, "");
  assert.equal(files(example), before);
  const items = (title: string) =>
    (output.stdout.split(`## ${title}\n\n`)[1]?.split("\n\n## ")[0] ?? "")
      .split("\n")
      .filter((line) => line.startsWith("- "));
  return {
    exitCode: output.exitCode,
    report: output.stdout,
    mutants: items("Mutantes"),
    failures: items("Falhas"),
  };
}

/** Stryker takes longer than the limit of a common test. */
const slow = { timeout: 60_000 };

const quota = "src/cli/quota.ts";
const quotaTest = "src/cli/test/quota.test.ts";
const low = "export const isLow = (left: number) => left < 3;\n";
const high = "export const isHigh = (left: number) => left > 9;\n";
const testOf = (...assertions: readonly string[]) => `import assert from "node:assert/strict";
import { test } from "node:test";
import * as quota from "../quota.ts";

await test("quota", () => {
${assertions.map((assertion) => `  assert.equal(${assertion});\n`).join("")}});
`;
/** Neither tells its comparison from the one that also takes the limit. */
const looseLow = ["quota.isLow(1), true", "quota.isLow(8), false"];
const looseHigh = ["quota.isHigh(20), true", "quota.isHigh(1), false"];

await describe("what is altered", async () => {
  await test(
    "a changed line with a mutant that no test accuses, but not an old one",
    slow,
    async () => {
      const example = exampleRepository({ [quota]: low, [quotaTest]: testOf(...looseLow) });
      example.write(quota, `${low}${high}`);
      example.write(quotaTest, testOf(...looseLow, ...looseHigh));
      const { exitCode, report, mutants, failures } = await run(example);
      assert.deepEqual(failures, [
        `- **${quota}:2**: sobrevivente: \`left > 9\` virou \`left >= 9\``,
      ]);
      assert.deepEqual(mutants, ["- cli: 4 acusados, 0 com erro ao rodar, 1 sobreviventes"]);
      assert.match(report, /^# test:mutation: reprovada$/m);
      assert.equal(exitCode, 1);
    },
  );

  await test("the same line, with the test that was missing", slow, async () => {
    const example = exampleRepository({ [quota]: low, [quotaTest]: testOf(...looseLow) });
    example.write(quota, `${low}${high}`);
    example.write(quotaTest, testOf(...looseLow, ...looseHigh, "quota.isHigh(9), false"));
    example.commit();
    const { exitCode, report, mutants, failures } = await run(example, "--base=origin/main");
    assert.deepEqual(failures, []);
    assert.deepEqual(mutants, ["- cli: 5 acusados, 0 com erro ao rodar, 0 sobreviventes"]);
    assert.match(report, /^# test:mutation: verde$/m);
    assert.equal(exitCode, 0);
  });

  await test("the stand-in without the cases, a new file and an ignored line", slow, async () => {
    const example = exampleRepository();
    const slots = "src/resources/api-test/slots.ts";
    const inCase = 'slots.request({ work: "w2" })';
    const inStandIn = "  let taken = 0;";
    const text = readFileSync(join(example.root, slots), "utf8")
      .replace(inCase, `2 > 1 && ${inCase}`)
      .replace(inStandIn, `${inStandIn}\n  if (limit < 0) throw new Error("x");`);
    // The example tree may change, and this line has to be there.
    assert.match(text, /2 > 1/);
    example.write(slots, text);
    const line = text.split("\n").indexOf(inStandIn) + 2;
    example.write(
      "src/resources/domain/flags.ts",
      `// Stryker disable next-line all: planted
export const isShort = (flag: string) => !flag;
export const isLong = (flag: string) => !flag;
`,
    );
    const { mutants, failures } = await run(example);
    const places = failures.map((line) => line.replace(/: `.*/, ""));
    assert.deepEqual([...new Set(places)].toSorted(), [
      `- **${slots}:${line}**: sobrevivente`,
      `- **${slots}:${line}**: sobrevivente, e nenhum teste passa por ali`,
      "- **src/resources/domain/flags.ts:2**: sobrevivente, porque um comentário manda o Stryker ignorar",
      "- **src/resources/domain/flags.ts:3**: sobrevivente, e nenhum teste passa por ali",
    ]);
    assert.deepEqual(mutants, ["- resources: 2 acusados, 0 com erro ao rodar, 7 sobreviventes"]);
  });

  await test("a whole part, when asked", slow, async () => {
    const example = exampleRepository({ [quota]: low, [quotaTest]: testOf(...looseLow) });
    const { failures } = await run(example, "--part=cli");
    assert.deepEqual(failures, [
      `- **${quota}:1**: sobrevivente: \`left < 3\` virou \`left <= 3\``,
    ]);
  });

  await test("nothing, when only what is never altered changed", async () => {
    const example = exampleRepository();
    example.write("docs/note.md", "# Note\n");
    assert.deepEqual((await run(example)).mutants, ["- não há código a alterar"]);
    example.git("rm", "--quiet", "src/resources/api-test/slots.ts");
    for (const file of [
      "src/resources/api/slots.ts",
      "src/resources/test/domain/helper.ts",
      "src/shared/sqlite/test/helper.ts",
      "src/shared/contract-cases/index.ts",
      "src/shared/machine-needs/index.ts",
      "src/assembly/program.ts",
      "src/resources/adapters/sandbox-program/main.go",
    ]) {
      example.write(file, "export const isLow = (left: number) => left < 3;\n");
    }
    const { exitCode, mutants, failures } = await run(example);
    assert.deepEqual([...mutants, ...failures], ["- não há código a alterar"]);
    assert.equal(exitCode, 0);
  });
});

await describe("what stops it", async () => {
  await test("a part without tests, and another whose tests already fail", slow, async () => {
    const example = exampleRepository({ "src/queries/test/full/planted.test.ts": "" });
    example.git("rm", "--quiet", "src/queries/test/overview.test.ts");
    example.change("src/queries/overview.ts");
    example.write(quota, low);
    example.write(quotaTest, testOf("quota.isLow(1), false"));
    const { exitCode, mutants, failures } = await run(example);
    assert.deepEqual(mutants, ["- cli: nada foi alterado", "- queries: nada foi alterado"]);
    assert.equal(failures[0], "- **cli**: os testes já falhavam");
    assert.match(failures[1] ?? "", /quota\.test\.ts > quota\*\*: AssertionError/);
    assert.equal(failures[2], "- **queries**: sem testes");
    assert.equal(failures.length, 3);
    assert.equal(exitCode, 1);
  });

  await test("a base or a part that is not there", async () => {
    const example = exampleRepository();
    const withoutBase = await run(example, "--base=other");
    assert.match(withoutBase.report, /a base não existe neste repositório \(other\)/);
    assert.equal(withoutBase.exitCode, 1);
    const withoutPart = await run(example, "--part=payments");
    assert.match(withoutPart.report, /a parte não existe: payments/);
    assert.equal(withoutPart.exitCode, 1);
  });

  await test("more than ten minutes", slow, async () => {
    const example = exampleRepository();
    example.write(quota, low);
    example.write(quotaTest, testOf(...looseLow));
    const clock = fakeClock();
    const ended = mutate({ base: "origin/main", root: example.root, clock });
    clock.advance(600_001);
    const mutation = await ended;
    assert.deepEqual(mutation.failures, [
      {
        where: "incompleta",
        reason: "a execução passou do teto de 600 s e parou. Não terminou: cli",
      },
    ]);
    assert.match(formatMutation(mutation), /^# test:mutation: incompleta$/m);
    assert.deepEqual(files(example), `?? ${quota}\n?? ${quotaTest}`);
  });
});
