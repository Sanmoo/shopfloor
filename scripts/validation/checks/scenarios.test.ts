import assert from "node:assert/strict";
import { test } from "node:test";
import { exampleRepository } from "../example-repository.ts";
import { fakeClock } from "../fake-clock.ts";
import { formatReport } from "../report.ts";
import { validate } from "../validate.ts";
import { scenarios } from "./scenarios.ts";

const feature = (...lines: string[]) =>
  ["# language: pt", "Funcionalidade: x", ...lines].join("\n");
const passes = `Dado uma Factory com 1 Vaga`;

/** Runs the scenarios that the change reaches, with the real Cucumber. */
async function run({ root }: { readonly root: string }) {
  const clock = fakeClock();
  return await validate({ mode: "ci", base: "origin/main", root, checks: [scenarios], clock });
}

/** The first line of each reason. */
async function failuresOf(files: Readonly<Record<string, string>>) {
  const example = exampleRepository();
  for (const [name, text] of Object.entries(files)) {
    example.write(`src/assembly/test/${name}`, text);
  }
  const { failures } = await run(example);
  return failures
    .map(({ where, reason }) => [where.replace("src/assembly/test/", ""), reason.split("\n")[0]])
    .toSorted(([a = ""], [b = ""]) => a.localeCompare(b));
}

await test("only the scenarios that really passed are approved", { timeout: 60_000 }, async () => {
  const failures = await failuresOf({
    "a-undefined.feature": feature("Cenário: a", "Dado algo que ninguém definiu"),
    "b-pending.feature": feature("Cenário: b", "Dado algo pendente", passes),
    "c-empty.feature": feature(),
    "d-failed.feature": feature("Cenário: d", passes, 'Então o Trabalho dele está em "x"'),
    "e-no-step.feature": feature("Cenário: e", "", "Cenário: e2", passes),
    "f-no-example.feature": feature(
      "Cenário: f",
      passes,
      "Esquema do Cenário: f2",
      "Dado uma Factory com <n> Vaga",
      "Exemplos:",
      "| n |",
    ),
    "g-invalid.feature": "isto não é Gherkin",
    "h-ok.feature": feature("Cenário: h", passes),
    "pending.ts": `
      import { Given } from "@cucumber/cucumber";
      Given("algo pendente", () => "pending");`,
  });
  const invalid = failures.pop();
  assert.equal(invalid?.[0], "g-invalid.feature");
  assert.match(invalid?.[1] ?? "", /\(1:1\): expected: /);
  assert.deepEqual(failures, [
    ["a-undefined.feature > a", "passo sem definição: algo que ninguém definiu"],
    ["b-pending.feature > b", "passo pendente: algo pendente"],
    ["c-empty.feature", "nenhum cenário no arquivo"],
    ["d-failed.feature > d", 'passo que falhou: o Trabalho dele está em "x"'],
    ["e-no-step.feature > e", "cenário sem nenhum passo"],
    ["f-no-example.feature > f2", "esquema sem exemplos"],
  ]);
});

await test("a process that dies in the middle fails, even with an exit code of zero", async () => {
  const [run] = await failuresOf({
    "dies.feature": feature("Cenário: antes", passes, "Cenário: morre", "Dado o fim"),
    "dies.ts": `
      import { Given } from "@cucumber/cucumber";
      Given("o fim", () => { console.error("bye"); process.exit(0); });`,
  });
  assert.equal(run?.[0], "dies.feature");
  assert.match(run?.[1] ?? "", /^o processo terminou antes dos cenários: /);
});

await test("a hook of the whole run that fails belongs to no scenario, and fails", async () => {
  const failures = await failuresOf({
    "ok.feature": feature("Cenário: ok", passes),
    "hook.ts": `
      import { AfterAll } from "@cucumber/cucumber";
      AfterAll(() => { throw new Error("boom"); });`,
  });
  // The hook is support, so every scenario of the tree runs with it.
  assert.deepEqual(
    failures.map(([where]) => where),
    ["labels.feature", "ok.feature", "slots.feature"],
  );
});

await test("a contract change runs only the main scenarios, and names them", async () => {
  const example = exampleRepository({
    // Gherkin does not ask for a space between two tags, and a comment may follow them.
    "src/assembly/test/glued.feature": feature("@lento@principal # x", "Cenário: colada", passes),
    "src/assembly/test/other.feature": feature(
      "@principal-não # @principal",
      "Cenário: x",
      "Dado z",
    ),
  });
  example.change("src/resources/api/slots.ts");
  const { failures, results } = await run(example);
  assert.deepEqual(failures, []);
  const main = results.flatMap(({ outcome }) => outcome.mainScenarios ?? []);
  assert.deepEqual(
    main
      .map(({ file, name, milliseconds }) => [file, name, milliseconds > 0] as const)
      .toSorted(([a], [b]) => a.localeCompare(b)),
    [
      ["src/assembly/test/glued.feature", "colada", true],
      ["src/assembly/test/slots.feature", "Um Ticket espera a Vaga que outro ocupa", true],
    ],
  );
});

await test("the report tells no main scenario yet from none in this change", async () => {
  const example = exampleRepository();
  const told = async () =>
    /## Cenários principais\n\n(.*)/.exec(formatReport(await run(example)))?.[1];
  example.change("src/resources/adapters/slot-store.ts");
  assert.equal(await told(), "- nenhum rodou");
  example.git("rm", "--quiet", "src/assembly/test/slots.feature");
  assert.equal(await told(), "- ainda não há nenhum: nenhum `.feature` tem a marca `@principal`");
});
