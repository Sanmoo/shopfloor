import { readdir } from "node:fs/promises";
import { scenarios } from "@factory/shared/scenarios";
import { expect, type TestContext } from "vitest";
import { changed } from "../domain/example.ts";
import { definitionFor } from "./definition.ts";

const token = "a1".repeat(100);
const commit = "1".repeat(40);

async function begin(t: TestContext) {
  const place = await definitionFor(t);
  const database = place.memory.open();
  t.onTestFinished(() => database.close());
  return {
    ...place,
    answers: [] as unknown[],
    /** Every row of every table. */
    records: () => {
      const tables = database.read.all("SELECT name FROM sqlite_schema WHERE type = 'table'");
      const rows = tables.map(({ name }) => database.read.all(`SELECT * FROM ${String(name)}`));
      return JSON.stringify(rows);
    },
  };
}

scenarios(import.meta.filename, begin, {
  "que alguém colou um token no lugar do nome da credencial de um perfil e fez o commit c1": ({
    commits,
  }) => {
    commits[commit] = changed("factory.yaml", "credential: claude-login", `credential: ${token}`);
  },
  "o time confere c1": async ({ answers, module }) => {
    answers.push(await module().definitionApplication.check({ commit }));
  },
  "o time aplica c1": async ({ answers, module }) => {
    const command = { id: "1-aa", author: "ops" };
    answers.push(await module().definitionApplication.apply({ command, commit }));
  },

  "ele é recusado, porque o valor da linha {int} de {code} não serve": (
    { answers },
    line,
    file,
  ) => {
    expect(answers.at(-1)).toMatchObject({
      kind: "refused",
      diagnostics: [{ code: "invalid-value", file, line }],
    });
  },
  "a recusa fica nos registros da Factory, sem nenhum arquivo de c1": async ({
    directory,
    records,
  }) => {
    expect(records()).toContain("invalid-value");
    expect(await readdir(directory, { recursive: true })).toEqual(["contents"]);
  },
  "o token não aparece em nenhuma das duas respostas, nem no log, nem nos registros": ({
    answers,
    logged,
    records,
  }) => {
    expect(answers).toHaveLength(2);
    expect(JSON.stringify([answers, logged]) + records()).not.toContain(token);
  },
});
