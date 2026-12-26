import assert from "node:assert/strict";
import { join } from "node:path";
import { describe, test } from "node:test";
import { exampleRepository } from "./example-repository.ts";
import { createPrograms } from "./programs.ts";

type Example = ReturnType<typeof exampleRepository>;

/** The real command, in the copy of the example tree. */
async function run({ root }: Example, ...args: readonly string[]) {
  using programs = createPrograms();
  const main = join(import.meta.dirname, "main.ts");
  // This test may itself run inside a test of Node.
  const env = { ...process.env, NODE_TEST_CONTEXT: undefined };
  // As in `package.json`: the coverage takes the types out of the code with a function under this warning.
  const options = ["--disable-warning=ExperimentalWarning", main, ...args];
  const output = await programs.run(process.execPath, options, { cwd: root, env });
  assert.equal(output.stderr, "");
  const report = output.stdout;
  return {
    exitCode: output.exitCode,
    report,
    /** The items of a section. */
    section: (title: string) =>
      (report.split(`## ${title}\n\n`)[1]?.split("\n\n## ")[0] ?? "")
        .split("\n")
        .filter((line) => line.startsWith("- ")),
  };
}

const failedPlaces = (section: readonly string[]) =>
  section.map((line) => /^- \*\*(.*?)\*\*: /.exec(line)?.[1] ?? line).toSorted();

/** A whole validation, with every tool, takes longer than the limit of a common test. */
const slow = { timeout: 60_000 };

const administrationTest = "src/administration/test/planted.test.ts";
const mainScenario = "src/assembly/test/planted.feature";
/** Whoever runs what it should not, or does not run what it should, changes the set of failures. */
const planted = {
  [administrationTest]: `import { test } from "node:test";

await test("always fails", () => {
  throw new Error("planted");
});
`,
  [mainScenario]: `# language: pt

@principal
Funcionalidade: Plantada

  Cenário: Sempre falha
    Dado uma Factory com 1 Vaga
    Quando o time cria o Ticket "t1" com a label "ready"
    Então o Trabalho dele está em "planted"
`,
};
const administration = `${administrationTest} > always fails`;
const scenario = `${mainScenario} > Sempre falha`;

const slots = "src/resources/api/slots.ts";
const slotsText = (granted: string, comment = "") =>
  `${comment}export type SlotAnswer = { readonly kind: "${granted}" } | { readonly kind: "full" };

export type Slots = {
  /** \`granted\` takes one slot. \`full\` takes none. */
  request(input: { readonly work: string }): Promise<SlotAnswer>;
};
`;

await describe("traps: the exact set of failures of each change", async () => {
  const rows: readonly [change: string, files: Record<string, string>, failures: string[]][] = [
    ["internal", { "src/resources/adapters/note.ts": "export type Note = string;\n" }, []],
    [
      "a shared mechanism",
      { "src/shared/sqlite/note.ts": "export type Note = string;\n" },
      [administration, scenario],
    ],
    ["a comment in a contract", { [slots]: slotsText("granted", "// A comment.\n") }, [scenario]],
    [
      "an answer that changes its name only in the contract",
      { [slots]: slotsText("accepted") },
      [
        scenario,
        "tipos: src/assembly",
        "tipos: src/resources",
        "tipos: src/retrospective",
        "tipos: src/steering",
      ],
    ],
  ];
  for (const [change, files, failures] of rows) {
    await test(change, slow, async () => {
      const example = exampleRepository(planted);
      for (const [file, text] of Object.entries(files)) example.write(file, text);
      const { exitCode, report, section } = await run(example, "ci");
      assert.deepEqual(failedPlaces(section("Falhas")), failures, report);
      assert.equal(exitCode, failures.length > 0 ? 1 : 0);
      // The failures are the end of the report.
      if (failures.length > 0) assert.match(report, /\n## Falhas\n\n(?!.*^## )/ms);
    });
  }
});

await describe("the quick cycle", async () => {
  await test("tests only the changed part, and the ci the whole set", slow, async () => {
    const example = exampleRepository();
    example.write(slots, slotsText("granted", "// A comment.\n"));
    const fast = await run(example, "fast");
    assert.equal(fast.exitCode, 0, fast.report);
    assert.deepEqual(fast.section("Partes alcançadas"), [
      `- resources, por ${slots}: todos os testes`,
    ]);
    assert.deepEqual(fast.section("Verificações"), [
      "- formatação: 1",
      "- linter: 1",
      "- testes: 1",
      "- tipos: 1",
    ]);
    const ci = await run(example, "ci", "--base=origin/main");
    assert.equal(ci.exitCode, 0, ci.report);
    assert.deepEqual(ci.section("Partes alcançadas"), [
      `- resources, por ${slots}: todos os testes, com cobertura`,
      `- retrospective, por ${slots}: só tipos e linter`,
      `- steering, por ${slots}: só tipos e linter`,
      `- assembly, por ${slots}: cenários principais`,
    ]);
    assert.deepEqual(ci.section("Verificações"), [
      "- arquitetura: 1",
      "- cenários: 1",
      "- duplicação: 5",
      "- formatação: 1",
      "- links: 1",
      "- linter: 1",
      "- mensagem de commit: 1",
      "- testes: 1",
      "- tipos: 4",
    ]);
  });

  await test("without a known base, it fails", slow, async () => {
    const example = exampleRepository();
    example.git("update-ref", "-d", "refs/remotes/origin/main");
    const { exitCode, section } = await run(example, "fast");
    assert.equal(exitCode, 1);
    assert.match(
      section("Falhas")[0] ?? "",
      /a base não existe neste repositório \(origin\/main\)/,
    );
  });

  await test("with only documentation, it formats and points to the ci", slow, async () => {
    const example = exampleRepository();
    example.write("README.md", "# Example\n");
    const { exitCode, section } = await run(example, "fast");
    assert.equal(exitCode, 0);
    assert.deepEqual(section("Verificações"), ["- formatação: 1"]);
    assert.deepEqual(section("Avisos"), ["- só a formatação rodou para README.md: use o test:ci"]);
  });

  await test("a changed scenario runs alone", slow, async () => {
    const example = exampleRepository(planted);
    const file = "src/assembly/test/labels.feature";
    example.git("mv", file, "src/assembly/test/ignored.feature");
    const { exitCode, report, section } = await run(example, "fast");
    assert.equal(exitCode, 0, report);
    assert.deepEqual(section("Partes alcançadas"), [
      `- assembly, por src/assembly/test/ignored.feature: src/assembly/test/ignored.feature`,
    ]);
  });
});

await test("the full validation runs everything, without a base", slow, async () => {
  const example = exampleRepository();
  example.git("update-ref", "-d", "refs/remotes/origin/main");
  const { exitCode, report, section } = await run(example, "full");
  assert.equal(exitCode, 0, report);
  assert.match(
    report,
    /^# test:full: verde\n\n- Rodou tudo: a validação integral não usa a seleção\n\n## Partes alcançadas\n/,
  );
  assert.doesNotMatch(report, /só na integral/);
  assert.deepEqual(section("Verificações"), [
    "- arquitetura: 1",
    "- cenários: 2",
    "- duplicação: 13",
    // Of the eleven parts besides the assembly: their types, and one process per file.
    "- execução isolada: 26",
    "- formatação: 1",
    "- links: 1",
    "- linter: 1",
    // Of the assembly: one process per file.
    "- testes: 2",
    "- tipos: 12",
    "- violações plantadas: 1",
  ]);
});

await test("an option that does not exist, and a broken permission list, fail", slow, async () => {
  const example = exampleRepository();
  assert.equal((await run(example, "ci", "--bases=x")).exitCode, 1);
  assert.equal((await run(example, "fast", "--base=x")).exitCode, 1);
  assert.equal((await run(example, "full", "--base=x")).exitCode, 1);
  example.write("src/steering/tsconfig.json", "{");
  const { exitCode, section } = await run(example, "ci");
  assert.equal(exitCode, 1);
  assert.match(section("Falhas")[0] ?? "", /src\/steering\/tsconfig\.json/);
});
