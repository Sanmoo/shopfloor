import type { Change } from "@factory/administration/api/types";
import type { Declared } from "@factory/administration/api/configuration-view";
import { describe, expect, test } from "vitest";
import type { Block } from "../src/api/types.ts";
import { facts, installation, note, stopped, table } from "./queries.ts";

const changes: Change[] = [
  { path: "definition.branch", before: "main", after: "release" },
  { path: "piRetries", before: null, after: "7" },
];
const ofChanges = table(
  null,
  ["Item", "Antes", "Depois"],
  [
    ["definition.branch", "main", "release"],
    ["piRetries", "—", "7"],
  ],
);
const check = ["factory config check"];
const inForce = [
  facts("Configuração vigente", {
    Revisão: "2",
    "Aplicada em": "2026-12-26 07:00 -03:00",
    Por: "ana",
  }),
  table(
    "Itens",
    ["Item", "Valor"],
    [
      ["definition.branch", "main"],
      ["piRetries", "5 (padrão)"],
    ],
  ),
];

describe("the Configuration", () => {
  test.for<{ declared: Declared; file: Block[] }>([
    { declared: { state: "applied" }, file: [facts("Arquivo", { Situação: "em dia" })] },
    {
      declared: { state: "not-applied", changes },
      file: [
        facts("Arquivo", { Situação: "tem mudanças não aplicadas" }, { Situação: check }),
        ofChanges,
      ],
    },
    {
      declared: { state: "unreadable", reason: "o arquivo não existe" },
      file: [
        facts(
          "Arquivo",
          { Situação: "não pode ser lido", Motivo: "o arquivo não existe" },
          { Motivo: check },
        ),
      ],
    },
  ])("in force, with the file $declared.state", async ({ declared, file }) => {
    const { configurationView, views } = installation();
    configurationView.viewed = { ...configurationView.viewed, declared };
    expect(await views().configuration()).toEqual({
      kind: "read",
      view: { complete: true, blocks: [...inForce, ...file] },
    });
  });

  test("with the records closed, no line that they refuse", async () => {
    const { configurationView, installationView, views } = installation();
    installationView.controller = { state: "stopped", end: null, at: null };
    installationView.closedAt = "2026-12-26T18:00:00.000Z";
    const declared: Declared = { state: "not-applied", changes };
    configurationView.viewed = { ...configurationView.viewed, declared };
    const { view } = await views().configuration();
    const file = facts("Arquivo", { Situação: "tem mudanças não aplicadas" });
    expect(view.blocks).toEqual([stopped, ...inForce, file, ofChanges]);
  });

  test("nobody applied one, and the Controller is stopped", async () => {
    const { configurationView, installationView, views } = installation();
    installationView.controller = { state: "stopped", end: null, at: null };
    configurationView.viewed = {
      kind: "read",
      revision: null,
      items: [],
      declared: { state: "not-applied", changes },
    };
    expect(await views().configuration()).toEqual({
      kind: "read",
      view: {
        complete: true,
        blocks: [
          stopped,
          note("Não há Configuração vigente."),
          facts("Arquivo", { Situação: "tem mudanças não aplicadas" }, { Situação: check }),
          ofChanges,
        ],
      },
    });
  });
});

describe("its history", () => {
  test("each revision, with its changes", async () => {
    const { configurationView, installationView, views } = installation();
    installationView.controller = { state: "stopped", end: null, at: null };
    configurationView.kept = [
      { number: 2, at: "2026-12-26T10:00:00.000Z", author: "ana", changes },
      { number: 1, at: "2026-12-25T10:00:00.000Z", author: "ops", changes },
    ];
    expect(await views().configurationHistory()).toEqual({
      kind: "read",
      view: {
        complete: true,
        blocks: [
          stopped,
          facts("Revisão 2", { "Aplicada em": "2026-12-26 07:00 -03:00", Por: "ana" }),
          ofChanges,
          facts("Revisão 1", { "Aplicada em": "2026-12-25 07:00 -03:00", Por: "ops" }),
          ofChanges,
        ],
      },
    });
  });

  test("nobody applied one", async () => {
    const { views } = installation();
    expect(await views().configurationHistory()).toEqual({
      kind: "read",
      view: { complete: true, blocks: [note("Nenhuma Configuração foi aplicada.")] },
    });
  });
});
