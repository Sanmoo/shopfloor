import { describe, expect, test } from "vitest";
import type { Block } from "../src/api/types.ts";
import { c1, c2, facts, installation, note, stopped, table } from "./queries.ts";

const v1 = `acme/factory-definition@${c1}` as const;
const v2 = `acme/factory-definition@${c2}` as const;
const at = "2026-12-26 07:00 -03:00";
const applied = { Versão: v1, "Aplicada em": at, Por: "ana" };
const source = facts("Fonte", {
  Fonte: "acme/factory-definition",
  "Última tentativa": at,
  "Última leitura": at,
  Commit: c1,
  Problema: "nenhum",
});
const line = (text: string): Block => ({ kind: "text", heading: null, text });
const closedAt = "2026-12-26T18:00:00.000Z";

describe("the Definition", () => {
  test("applied, and the last reading of its source", async () => {
    const { views } = installation();
    const blocks = [facts("Aplicada", { ...applied, "Cópia íntegra": "sim" }), source];
    expect(await views().definition()).toEqual({ kind: "read", view: { complete: true, blocks } });
  });

  test.for([
    { name: "", closed: null, next: [`factory definition check ${c1}`] },
    { name: ", and with the records closed no line that they refuse", closed: closedAt, next: [] },
  ])("with a damaged copy$name", async ({ closed, next }) => {
    const { definitionStatus, installationView, views } = installation();
    installationView.closedAt = closed;
    definitionStatus.applied = { ...definitionStatus.applied!, intact: false };
    const copy = { "Cópia íntegra": "não" };
    const { view } = await views().definition();
    expect(view.blocks).toEqual([
      facts("Aplicada", { ...applied, ...copy }, { "Cópia íntegra": next }),
      source,
    ]);
  });

  test("a new Installation, with the Controller stopped", async () => {
    const { definitionStatus, installationView, views } = installation();
    installationView.controller = { state: "stopped", end: null, at: null };
    Object.assign(definitionStatus, { applied: null, source: null });
    const { view } = await views().definition();
    const blocks = [stopped, note("Não há Definição aplicada."), line("factory definition check")];
    expect(view).toEqual({ complete: true, blocks });
  });

  test.for([
    { name: "", closed: null, next: ["factory definition check"] },
    { name: ", and with the records closed no line that they refuse", closed: closedAt, next: [] },
  ])("a source that was never read$name", async ({ closed, next }) => {
    const { definitionStatus, installationView, views } = installation();
    installationView.closedAt = closed;
    const problem = "O `git` não terminou em 60 segundos.";
    const last = definitionStatus.source!;
    definitionStatus.source = { ...last, commit: null, problem, lastReadAt: null };
    definitionStatus.applied = null;
    const { view } = await views().definition();
    expect(view.blocks).toEqual([
      note("Não há Definição aplicada."),
      ...next.map(line),
      facts(
        "Fonte",
        {
          Fonte: "acme/factory-definition",
          "Última tentativa": at,
          "Última leitura": "ainda não",
          Commit: "nenhum",
          Problema: problem,
        },
        { Problema: next },
      ),
    ]);
  });
});

describe("its history", () => {
  const history = (rows: string[][]) =>
    table(
      null,
      ["Número", "Versão", "Anterior", "Revisão da Configuração", "Quem", "Quando"],
      rows,
      { empty: "Nenhuma Definição foi aplicada." },
    );
  const rows = [
    ["3", v1, v2, "3", "ana", at],
    ["2", v2, v1, "1", "ana", at],
    ["1", v1, "—", "1", "ana", at],
  ];

  test.for([
    { limit: 3, more: [] },
    { limit: 2, more: ["Só os 2 mais recentes. Para ver mais: `--limit`."] },
    { limit: 1, more: ["Só o mais recente. Para ver mais: `--limit`."] },
  ])("three applications, at most $limit", async ({ limit, more }) => {
    const { definitionStatus, views } = installation();
    const act = { author: "ana", recordedAt: "2026-12-26T10:00:00.000Z" };
    definitionStatus.entries = [
      { ...act, number: 3, version: v1, previous: v2, configurationRevision: 3 },
      { ...act, number: 2, version: v2, previous: v1, configurationRevision: 1 },
      { ...act, number: 1, version: v1, previous: null, configurationRevision: 1 },
    ];
    expect(await views().definitionHistory({ limit })).toEqual({
      kind: "read",
      view: { complete: true, blocks: [history(rows.slice(0, limit)), ...more.map(note)] },
    });
  });

  test("nobody applied one", async () => {
    const { views } = installation();
    const { view } = await views().definitionHistory({ limit: 50 });
    expect(view).toEqual({ complete: true, blocks: [history([])] });
  });
});
