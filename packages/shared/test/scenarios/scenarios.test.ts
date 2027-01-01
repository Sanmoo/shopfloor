import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { expect, test } from "vitest";
import { type InlineConfig, startVitest } from "vitest/node";
import { scenarios } from "../../src/scenarios/index.ts";

async function run(options: InlineConfig = {}) {
  const vitest = await startVitest("test", [], {
    config: false,
    cache: false,
    root: import.meta.dirname,
    include: ["scenarios.ts"],
    watch: false,
    reporters: [{}],
    ...options,
  });
  const results = vitest.state.getTestModules().flatMap((module) =>
    [...module.children.allTests()].map((each) => {
      const { state, errors = [] } = each.result();
      const [error] = errors;
      const at = error?.stacks?.[0];
      return {
        name: each.fullName,
        state,
        message: error?.message.replace(/\(.*\//, "("),
        difference: [error?.expected, error?.actual],
        line: at && `${basename(at.file)}:${at.line}`,
      };
    }),
  );
  await vitest.close();
  return results;
}

test("each scenario is a test, and a failure says the step, its line and the difference", async () => {
  expect(await run()).toMatchObject([
    { name: "Contar > Certo", state: "passed" },
    { name: "Contar > Somar 1", state: "passed" },
    {
      name: "Contar > Somar 5",
      state: "failed",
      message: "o total é 8 (scenarios.feature:19)\nexpected 7 to be 8 // Object.is equality",
      difference: ["8", "7"],
      line: "scenarios.ts:22",
    },
    {
      name: "Contar > Não confere nada",
      state: "failed",
      message: "alguém olha a conta (scenarios.feature:30)\nno `expect` ran in it",
    },
    {
      name: "Contar > É interrompido",
      state: "failed",
      message: "alguém interrompe a conta (scenarios.feature:33)\nThis operation was aborted",
    },
    {
      name: "Contar > Erra sem parar",
      state: "failed",
      message:
        "o total é 3, e a conta segue (scenarios.feature:37)\nexpected 2 to be 3 // Object.is equality",
    },
  ]);
});

test("no scenario runs beside another one", async () => {
  const results = await run({ sequence: { concurrent: true } });
  expect(results).toHaveLength(6);
  for (const { message } of results) expect(message).toContain("never runs beside another");
});

const scenario = "  Cenário: a\n    Então algo\n";
const outline = `${scenario}\n  Esquema do Cenário: b\n    Então algo\n`;
test.for<[name: string, body: string | null, problem: string]>([
  ["an empty file", null, "x.feature:1: no scenario"],
  ["no scenario", "", "x.feature:2: no scenario"],
  [
    "a rule without a scenario, whose steps would not run",
    `${scenario}\n  Regra: b\n    Contexto:\n      Dado algo\n`,
    "x.feature:7: no scenario",
  ],
  ["a scenario without steps", `${scenario}\n  Cenário: b\n`, "b (x.feature:7): no «Então»"],
  [
    "a scenario without «Então»",
    `${scenario}\n  Cenário: b\n    Quando algo\n`,
    "b (x.feature:7): no «Então»",
  ],
  [
    "a set-up without steps",
    `  Contexto: Dado algo\n\n${scenario}`,
    "x.feature:4: a set-up without",
  ],
  [
    "a column that no step names",
    `${outline}\n    Exemplos:\n      | x |\n      | 1 |\n`,
    "b (x.feature:7): no step uses the column «x»",
  ],
  [
    "a name that is not a column",
    `${scenario}    E o <x>\n`,
    "o <x> (x.feature:6): «<x>» is not a column",
  ],
  ["an outline without a table of examples", outline, "b (x.feature:7): no example"],
  [
    "an outline with an empty table",
    `${outline}\n    Exemplos:\n      | x |\n`,
    "b (x.feature:7): no example",
  ],
  [
    "an outline with an empty table after a full one",
    `${outline}\n    Exemplos:\n      | x |\n      | 1 |\n\n    Exemplos:\n      | x |\n`,
    "b (x.feature:7): no example",
  ],
  [
    "a mistake in the keyword of the first step",
    "  Cenário: a\n    Ddo algo\n    Então algo\n",
    "got 'Ddo algo'",
  ],
  [
    "a mistake in the keyword of the first scenario",
    `  Cenário b\n    Quando algo\n\n${scenario}`,
    "got 'Cenário b'",
  ],
  [
    "a mistake in the keyword of a set-up",
    `  Contexto\n    Dado algo\n\n${scenario}`,
    "got 'Contexto'",
  ],
  ["a row without its last «|»", `${scenario}    E o dia:\n      | 1 | 2\n`, "got '| 1 | 2'"],
  ["a tag", `  @skip\n${scenario}`, "got '@skip'"],
  ["a step with «*»", `${scenario}    * algo\n`, "algo (x.feature:6): its keyword does not say"],
  [
    "a first step with «E»",
    `${scenario}\n  Cenário: b\n    E algo\n    Então algo\n`,
    "algo (x.feature:8): its keyword does not say",
  ],
  [
    "a code that ignores the value of its text",
    `${scenario}    E ignora 3\n`,
    "ignora 3 (x.feature:6): its code ignores a value",
  ],
  [
    "a step that nobody wrote",
    `  Contexto:\n    Dado outro\n\n${scenario}`,
    "outro (x.feature:5): 0 steps match",
  ],
  ["a step that two match", `${scenario}    E o 2\n`, "o 2 (x.feature:6): 2 steps match"],
  ["a step that is also common", `${scenario}    E de novo\n`, "de novo (x.feature:6): 2 steps"],
  [
    "a common code that ignores the value of its text",
    `${scenario}    E deixa 3\n`,
    "deixa 3 (x.feature:6): its code ignores a value",
  ],
  ["a step left over", "  Cenário: a\n    Então o dia\n", "x.feature: no scenario uses «algo»"],
  [
    "a table without «:»",
    `${scenario}      | 1 |\n`,
    "algo (x.feature:5): a table comes after «:»",
  ],
  ["«:» without a table", `${scenario}    E o dia:\n`, "o dia: (x.feature:6): a table comes after"],
  ["a text block", `${scenario}      """\n      x\n      """\n`, 'got \'"""\''],
  ["a line that is not Gherkin", `${scenario}    outro\n`, "(6:5): expected:"],
])("%s is refused", async ([, body, problem], t) => {
  const folder = await mkdtemp(join(tmpdir(), "scenarios-"));
  t.onTestFinished(() => rm(folder, { recursive: true }));
  const text = body === null ? "" : `# language: pt\nFuncionalidade: x\n\n${body}`;
  await writeFile(join(folder, "x.feature"), text);

  let refusal = "";
  try {
    const own = {
      algo: () => {},
      "o {int}": () => {},
      "o {word}": () => {},
      "o dia:": (_world: null, _rows: string[][]) => {},
      "ignora {int}": () => {},
      "de novo": () => {},
    };
    const common = { "de novo": () => {}, "deixa {int}": () => {} };
    scenarios(join(folder, "x.test.ts"), async () => null, own, common);
  } catch (error) {
    refusal = String(error).replaceAll(/[^\s(]*\/x\.feature/g, "x.feature");
  }
  expect(refusal).toContain(problem);
});
