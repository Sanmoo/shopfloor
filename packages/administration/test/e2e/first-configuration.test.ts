import { readFile } from "node:fs/promises";
import { relative } from "node:path";
import { scenarios } from "@factory/shared/scenarios";
import { assert, expect, type TestContext } from "vitest";
import { openInstallation } from "../../src/module.ts";
import { example } from "../domain/example.ts";
import { administrationFor } from "./administration.ts";

const line = "MIIEpAIBAAKCAQEA";
const key = `|\n    -----BEGIN RSA ${"PRIVATE KEY"}-----\n    ${line}\n    -----END-----`;

async function begin(t: TestContext) {
  const place = await administrationFor(t);
  const database = place.memory.open();
  t.onTestFinished(() => database.close());
  return { ...place, database, answer: undefined as unknown };
}

/** What a module reads after the first revision. */
async function valuesOf<A extends { kind: string }>(reading: { current(): Promise<A> }) {
  const answer = await reading.current();
  assert(answer.kind === "configured");
  return answer as Extract<A, { kind: "configured" }>;
}

scenarios(import.meta.filename, begin, {
  "uma Instalação preparada, com o `config.yaml` ainda por preencher": async (world) => {
    const { root, clock, module } = world;
    await openInstallation({ root, release: "0.1.0", clock }).preparation.prepare();
    // What the loop does goes to the log too.
    module().start();
  },
  "o time aplica a Configuração": async (world) => {
    world.answer = await world.apply("ops");
  },
  "o time cola a chave do GitHub App em `githubApp.privateKey`, no lugar do nome do arquivo": ({
    write,
  }) => write(example.replace("github-app.pem", key)),
  "o time preenche o `config.yaml` com valores que servem": ({ write }) => write(example),

  "ela é recusada, porque faltam {int} campos": ({ answer }, count) => {
    const problems = Array(count).fill({ code: "missing-field" });
    expect(answer).toMatchObject({ kind: "refused", problems });
  },
  "ela é recusada, porque o valor de {code} não serve": ({ answer }, path) => {
    expect(answer).toMatchObject({ kind: "refused", problems: [{ code: "invalid-value", path }] });
  },
  "a chave não aparece na resposta, na consulta da Configuração, no log nem nos registros da Factory":
    async ({ database, answer, module, logged }) => {
      const tables = database.read.all("SELECT name FROM sqlite_schema WHERE type = 'table'");
      const rows = tables.flatMap(({ name }) => database.read.all(`SELECT * FROM ${String(name)}`));
      // The receipts of the two refusals are there.
      expect(JSON.stringify(rows)).toContain("invalid-value");
      const viewed = await module().configurationView.view();
      expect(JSON.stringify([answer, rows, viewed, logged])).not.toContain(line);
    },
  "a revisão {int} passa a valer": async ({ answer, module }, revision) => {
    expect(answer).toMatchObject({ kind: "applied", revision });
    expect((await module().configurationView.view()).declared).toEqual({ state: "applied" });
    expect(await valuesOf(module().trustSource)).toMatchObject({ revision });
  },
  "o `config.yaml` continua como o time o escreveu": async ({ file }) => {
    expect(await readFile(file, "utf8")).toBe(example);
  },
  "os módulos leem o que o time preencheu:": async ({ root, module }, rows) => {
    const definition = await valuesOf(module().trustSource);
    const { references } = await valuesOf(module().reservedReferences);
    const { providers } = await valuesOf(module().sandboxProviders);
    const app = await module().account();
    assert(app.kind === "known");
    expect(rows).toEqual([
      ["repositório da Definição", definition.source],
      ["branch da Definição", definition.branch],
      ["modo de aplicação da Definição", definition.apply],
      ["Provedor de Sandbox", providers.map(({ name }) => name).join(", ")],
      ["arquivo da chave do Provedor", providers[0]!.key],
      ["número do GitHub App", String(app.appId)],
      ["arquivo da chave do GitHub App", relative(root, app.privateKeyPath)],
      ["referências reservadas", references.join(", ")],
    ]);
  },
  "leem o padrão no que o time não preencheu:": async ({ module }, rows) => {
    const { providers } = await valuesOf(module().sandboxProviders);
    const { seconds } = await valuesOf(module().pollingCadence);
    const harness = await valuesOf(module().harnessSettings);
    const { timeZone } = await valuesOf(module().timeZone);
    expect(rows).toEqual([
      ["região do Provedor", providers[0]!.region],
      ["tamanho das Sandboxes", providers[0]!.size],
      ["segundos entre as leituras do GitHub", String(seconds)],
      ["novas tentativas quando o modelo falha", String(harness.piRetries)],
      ["subagentes ao mesmo tempo", String(harness.simultaneousDelegations)],
      ["fuso horário", timeZone],
    ]);
    // These, and no other, are the ones that the team left out.
    const { items } = await module().configurationView.view();
    const defaults = items.flatMap(({ value, isDefault }) => (isDefault ? [value] : []));
    expect(defaults.toSorted()).toEqual(rows.map(([, value]) => value!).toSorted());
  },
});
