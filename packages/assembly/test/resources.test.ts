import { mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { openDatabase } from "@factory/shared/sqlite";
import { expect, test } from "vitest";
import { example, installationFor } from "./installation.ts";

const owner = { type: "work", unit: "W1" } as const;
const database = "records/resources/records.db";
const guide = "Siga «Registro estragado», no guia de instalação.";

/** What a person reads, without what aligns the columns. */
const plain = (out: string) => out.replaceAll(/ {2,}/g, " ");

test("each line tells of a slot in use and of a damaged record, and nobody pulls the provider from under them", async (t) => {
  const { root, line, live } = await installationFor(t);
  expect(await line("factory config apply")).toMatchObject({ code: 0 });
  await live({}, async (_administration, _definition, { slots }) => {
    expect(await slots.request({ id: "V1", owner })).toEqual({ kind: "granted" });
  });
  const records = openDatabase(join(root, database), [""]);
  records.transaction((db) => db.run("INSERT INTO images VALUES ('I1', '{', 0)"));
  records.close();
  const said = async (typed: string) => {
    const { code, out } = (await line(typed)) as { code: number; out: string };
    return { code, out: plain(out) };
  };

  const status = await said("factory status");
  expect(status.code).toBe(0);
  expect(status.out).toContain("\nVagas 1 de 1\n");
  expect(status.out).toMatch(/\nProblemas .+\n factory problem\n/);
  expect(status.out).toContain("\nW1 main ");
  for (const typed of ["factory problem", "factory image"]) {
    expect(await said(typed)).toEqual({ code: 3, out: expect.stringContaining("I1") as string });
  }

  const holding = { out: expect.stringContaining("Vaga V1") as string };
  expect(await said("factory records close")).toEqual({ code: 3, ...holding });
  await writeFile(join(root, "config.yaml"), example.replace("prj_123", "prj_456"));
  expect(await said("factory config check")).toEqual({ code: 2, ...holding });
  expect(await said("factory resource S9 verify")).toMatchObject({ code: 2 });
});

test("the stop waits for Resources, and tells what is missing", async (t) => {
  const { root, clock, line, live } = await installationFor(t);
  const reference = "docs-token";
  const credential = join(root, "credentials", reference);
  await mkdir(join(root, "credentials"));
  await writeFile(credential, "a value", { mode: 0o600 });
  expect(await line("factory config apply")).toMatchObject({ code: 0 });
  const code = await live({}, async (_administration, _definition, { accessGrants }) => {
    const mcp = { name: "docs", purpose: "mcp", reference, destination: "docs" } as const;
    const granted = await accessGrants.grant({ id: "C1", owner, items: [mcp], restrictions: [] });
    expect(granted).toEqual({ kind: "granted", paths: { docs: credential } });
    expect(await line("factory stop")).toMatchObject({ code: 0 });
    for (const _round of [1, 2, 3]) await clock.advance(2000);
    const { out } = (await line("factory status")) as { out: string };
    expect(plain(out)).toMatch(/\nPARADA\n.+\nRecursos .*Concessão C1/);
    await accessGrants.end({ id: "C1" });
  });
  expect(code).toBe(0);
});

test("without the database of Resources, nothing starts nor acts, and no view seems to be empty", async (t) => {
  const { root, line, live, logged } = await installationFor(t);
  expect(await line("factory config apply")).toMatchObject({ code: 0 });
  await rm(join(root, database));

  const reason = `O banco \`${database}\` não abre: o arquivo não existe.`;
  expect(await live()).toBe(2);
  expect(logged().at(-1)).toMatchObject({ code: "start-refused", reasons: [`${reason} ${guide}`] });
  for (const [typed, start] of [
    ["factory resource S1 verify", ""],
    ["factory stop", "O Controlador já está parado. "],
  ] as const) {
    expect(await line(typed)).toMatchObject({
      code: 2,
      out: "",
      err: `${start}${reason} Nada foi feito. ${guide} As leituras continuam, sem esta parte.\n`,
    });
  }

  const stopped = "O Controlador está parado. Isto é o que estava gravado.";
  const unavailable =
    "Atenção: Recursos: indisponível agora. A causa está no registro do Controlador ou, com ele parado, na saída de erro.";
  const nothingElse = { code: 3, out: `${stopped}\n\n${unavailable}\n` };
  expect(await line("factory problem")).toMatchObject(nothingElse);
  expect(await line("factory image")).toMatchObject(nothingElse);
  expect(await line("factory status")).toMatchObject({
    code: 3,
    out: `\
Release      0.1.0
Controlador  nunca partiu
  factory run

INSTALAÇÃO
Configuração  revisão 1
Definição     nenhuma

ESPERA UMA PESSOA
O quê      Situação                   Desde
Definição  não há Definição aplicada  —
  factory definition check

${stopped}

${unavailable}
`,
  });
});
