import type { Expected } from "@factory/definition/api-test/definition-application";
import type { Change } from "@factory/definition/api/definition-application";
import type { DefinitionVersion, Diagnostic } from "@factory/definition/api/types";
import { describe, expect, test } from "vitest";
import { installation } from "./cli.ts";

const commit = "1".repeat(40);
const version: DefinitionVersion = `acme/factory-definition@${commit}`;
const base: DefinitionVersion = `acme/factory-definition@${"2".repeat(40)}`;
const id = "1-6a3f0c52-0d3b-4d0e-9f57-3c1f2f0a7b11";

const change = (
  path: string,
  kind: Change["change"],
  [before, after]: readonly [string | null, string | null],
  reachesRunning = false,
): Change => ({ path, change: kind, before, after, reachesRunning });
const file = [null, null] as const;
const changes = [
  change("profiles[0].model", "changed", ['"a"', '"b"'], true),
  change("targets.shop.base", "added", [null, '"main"']),
  change("agents.builder.skills", "removed", ["[]", null]),
  change("prompts/build.md", "changed", file),
  change("prompts/new.md", "added", file),
  change("prompts/old.md", "removed", file),
];
const ofChanges = `\
Caminho                Mudança  Vale já  Antes                Depois
profiles[0].model      mudou    sim      "a"                  "b"
targets.shop.base      novo     não      —                    "main"
agents.builder.skills  saiu     não      []                   —
prompts/build.md       mudou    não      conteúdo do arquivo  conteúdo do arquivo
prompts/new.md         novo     não      —                    conteúdo do arquivo
prompts/old.md         saiu     não      conteúdo do arquivo  —
`;

const found = (one: Partial<Diagnostic>): Diagnostic => ({
  severity: "error",
  code: "unknown-reference",
  path: null,
  file: null,
  line: null,
  column: null,
  message: "`old` não existe.",
  fix: "Use outro.",
  affected: [],
  ...one,
});
const errors = [
  found({ path: "agents/builder.skills[0]", file: "agents/builder.yaml", line: 3, column: 10 }),
  found({ file: "factory.yaml", line: 4 }),
  found({ path: "agents/old", file: "agents/old.yaml" }),
  found({ file: "notes.txt" }),
  found({ affected: ["acme/app#41 (w1)", "acme/app#57 (w1)"] }),
];
const ofErrors = `\
Onde                      Problema           Como corrigir
agents/builder.yaml:3:10  \`old\` não existe.  Use outro.
factory.yaml:4            \`old\` não existe.  Use outro.
agents/old.yaml           \`old\` não existe.  Use outro.
notes.txt                 \`old\` não existe.  Use outro.
—                         \`old\` não existe.  Use outro. Afeta: acme/app#41 (w1), acme/app#57 (w1).
`;
const warning = found({
  severity: "warning",
  code: "unused-component",
  file: "factory.yaml",
  line: 2,
  column: 1,
  message: "Ninguém o usa.",
  fix: "Tire-o.",
});
const ofWarning = `\
AVISOS
Onde              Problema        Como corrigir
factory.yaml:2:1  Ninguém o usa.  Tire-o.
`;
const unread = found({ severity: "inconclusive", code: "not-read" });
const ofUnread = `\
Onde  Problema           Como corrigir
—     \`old\` não existe.  Use outro.
`;

const served = { base, changes, diagnostics: [] };
const checked = { commit, repaired: false, ...served };
const serves = `O commit ${commit} pode ser aplicado.\n`;
const toApply = `Para aplicar: \`factory definition apply ${commit}\`.\n`;
const refusal = `A Definição ${version} não pode ser aplicada. Nada mudou.\n`;
const unknown = "Não foi possível conferir. Nada mudou.\n";
const repaired = "A cópia guardada deste commit estava estragada e foi consertada.\n";
const first = "É a primeira Definição desta Instalação.\n";
const incomparable = "Não foi possível comparar com a aplicada.\n";
const notConfigured = "A Instalação não tem Configuração vigente: `factory config apply`.\n";
const stopping = "O Controlador está parando e não aceita isto agora. Nada mudou.\n";

describe("`factory definition check`", () => {
  test.for<{
    name: string;
    answer: NonNullable<Expected["check"]>;
    code?: number;
    out: readonly string[];
  }>([
    {
      name: "valid, with what changes",
      answer: { kind: "valid", ...checked },
      out: [serves, ofChanges, toApply],
    },
    {
      name: "valid, with warnings",
      answer: { kind: "valid", ...checked, diagnostics: [warning] },
      out: [serves, ofChanges, ofWarning, toApply],
    },
    {
      name: "valid, and the copy was repaired",
      answer: { kind: "valid", ...checked, repaired: true },
      out: [serves, repaired, ofChanges, toApply],
    },
    {
      name: "valid, and nothing changes",
      answer: { kind: "valid", ...checked, changes: [] },
      out: [serves, "Nada muda no comportamento.\n", toApply],
    },
    {
      name: "valid, and it is the first one",
      answer: { kind: "valid", ...checked, changes: null, base: null },
      out: [serves, first, toApply],
    },
    {
      name: "valid, and there is nothing to compare with",
      answer: { kind: "valid", ...checked, changes: null },
      out: [serves, incomparable, toApply],
    },
    {
      name: "refused",
      answer: {
        kind: "refused",
        version,
        ...checked,
        diagnostics: [...errors, warning],
        repaired: true,
      },
      code: 2,
      out: [refusal, repaired, ofErrors, ofChanges, ofWarning],
    },
    {
      name: "inconclusive",
      answer: {
        kind: "inconclusive",
        ...checked,
        diagnostics: [unread, warning],
        repaired: true,
      },
      code: 3,
      out: [unknown, repaired, ofUnread, ofWarning],
    },
    {
      name: "no-configuration",
      answer: { kind: "no-configuration" },
      code: 2,
      out: [notConfigured],
    },
    { name: "not-now", answer: { kind: "not-now" }, code: 3, out: [stopping] },
  ])("$name", async ({ answer, code = 0, out }) => {
    const { definitionApplication, run } = installation();
    definitionApplication.expected.set(commit, { check: answer });
    const done = { kind: "done", code, out: out.join("\n"), err: "" };
    expect(await run(`factory definition check ${commit}`)).toEqual(done);
  });

  test("in a narrow window, the problem stays in its line, and not what is shorter", async () => {
    const { definitionApplication, run } = installation();
    const answer = { kind: "inconclusive", ...checked, diagnostics: [unread] } as const;
    definitionApplication.expected.set(commit, { check: answer });
    const { out } = await run(`factory definition check ${commit}`, {
      widths: { out: 30, err: null },
    });
    expect(out).toContain(`\
Onde  Problema
—     \`old\` não existe.
  Como corrigir: Use outro.
`);
  });

  test("incomplete-commit", async () => {
    const { run } = installation();
    const out = "Use o commit inteiro, com 40 dígitos.\n";
    const done = { kind: "done", code: 2, out, err: "" };
    expect(await run("factory definition check 1c0e")).toEqual(done);
  });

  test("a value is cut after 200 characters", async () => {
    const { definitionApplication, run } = installation();
    const long = "é".repeat(201);
    const cut = [change("a", "changed", [long.slice(1), long])];
    definitionApplication.expected.set(commit, {
      check: { kind: "valid", ...checked, changes: cut },
    });
    const { out } = await run(`factory definition check ${commit}`);
    expect(out).toContain(`  ${"é".repeat(200)}  ${"é".repeat(200)}…\n`);
  });
});

describe("`factory definition apply`", () => {
  const superseded = (cause: string) =>
    `Nada foi aplicado, porque algo mudou durante a conferência: ${cause}. Confira de novo: \`factory definition check ${commit}\`.\n`;

  test.for<{
    name: string;
    answer: NonNullable<Expected["apply"]>;
    code?: number;
    out: readonly string[];
  }>([
    {
      name: "applied",
      answer: { kind: "applied", version, ...served, diagnostics: [warning] },
      out: [`Aplicada a Definição ${version}. Antes: ${base}.\n`, ofChanges, ofWarning],
    },
    {
      name: "applied, the first one",
      answer: { kind: "applied", version, base: null, changes: null, diagnostics: [] },
      out: [`Aplicada a Definição ${version}. Antes: nenhuma.\n`, first],
    },
    {
      name: "restored",
      answer: { kind: "restored" },
      out: ["Esta já é a Definição aplicada. A cópia dela estava estragada e foi consertada.\n"],
    },
    {
      name: "nothing-to-apply",
      answer: { kind: "nothing-to-apply" },
      out: ["Esta já é a Definição aplicada.\n"],
    },
    {
      name: "refused",
      answer: { kind: "refused", version, base, changes: null, diagnostics: errors },
      code: 2,
      out: [refusal, ofErrors, incomparable],
    },
    {
      name: "superseded by a binding",
      answer: { kind: "superseded", cause: "binding" },
      code: 2,
      out: [superseded("um Trabalho começou")],
    },
    {
      name: "superseded by another Definition",
      answer: { kind: "superseded", cause: "definition" },
      code: 2,
      out: [superseded("outra Definição foi aplicada")],
    },
    {
      name: "superseded by the Configuration",
      answer: { kind: "superseded", cause: "configuration" },
      code: 2,
      out: [superseded("a Configuração mudou")],
    },
    {
      name: "inconclusive",
      answer: { kind: "inconclusive", diagnostics: [unread] },
      code: 3,
      out: [unknown, ofUnread],
    },
    {
      name: "no-configuration",
      answer: { kind: "no-configuration" },
      code: 2,
      out: [notConfigured],
    },
    { name: "not-now", answer: { kind: "not-now" }, code: 3, out: [stopping] },
  ])("$name", async ({ answer, code = 0, out }) => {
    const { definitionApplication, state, run } = installation();
    definitionApplication.expected.set(commit, { apply: answer });
    const said = await run(`factory definition apply ${commit}`);
    expect(said).toMatchObject({ kind: "done", code, out: out.join("\n") });
    expect(state.stillOpen).toBe(0);
  });

  test("conflict and stale-epoch", async () => {
    const { definitionApplication, run } = installation();
    definitionApplication.expected.set(commit, { apply: { kind: "nothing-to-apply" } });
    await run(`factory definition --id ${id} apply ${commit}`);
    const other = "9".repeat(40);
    expect(await run(`factory definition --id ${id} apply ${other}`)).toMatchObject({
      code: 2,
      out: expect.stringContaining("já foi usada com outro comando") as string,
    });
    const old = id.replace("1-", "0-");
    expect(await run(`factory definition --id ${old} apply ${commit}`)).toMatchObject({
      code: 2,
      out: expect.stringContaining("é de antes da última restauração") as string,
    });
  });
});
