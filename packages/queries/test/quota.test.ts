import type { Window } from "@factory/administration/api/provider-usage";
import { expect, test } from "vitest";
import { installation, note, stopped, table } from "./queries.ts";

const credential = "github:123456";
const windows: Window[] = [
  { credential, bucket: "core", until: "2026-12-26T10:25:00.000Z" },
  { credential, bucket: null, until: "2026-12-26T10:03:00.000Z" },
];
const left = (rows: string[][]) =>
  table("Cota da credencial", ["Credencial", "Balde", "Resta", "Lida em"], rows, {
    empty: "Nenhuma leitura da cota ainda.",
  });
const closed = (rows: string[][]) =>
  table("Janelas fechadas", ["Credencial", "Balde", "Abre em"], rows, {
    empty: "Nenhuma janela fechada.",
  });
const ofWindows = closed([
  [credential, "core", "2026-12-26 07:25 -03:00"],
  [credential, "todos", "2026-12-26 07:03 -03:00"],
]);

test("with the Controller, what is left and the windows", async () => {
  const { providerUsage, views } = installation();
  const buckets = [
    { bucket: "core", remaining: 4990, readAt: "2026-12-26T10:00:00.000Z" },
    { bucket: "graphql", remaining: 0, readAt: "2026-12-26T10:01:00.000Z" },
  ];
  providerUsage.usage = { kind: "counted", credentials: [{ credential, buckets }], windows };
  expect(await views().quota()).toEqual({
    kind: "read",
    view: {
      complete: true,
      blocks: [
        left([
          [credential, "core", "4990", "2026-12-26 07:00 -03:00"],
          [credential, "graphql", "0", "2026-12-26 07:01 -03:00"],
        ]),
        ofWindows,
      ],
    },
  });
});

test("with a Controller that read nothing yet, it says so", async () => {
  const { providerUsage, views } = installation();
  providerUsage.usage = { kind: "counted", credentials: [], windows: [] };
  const { view } = await views().quota();
  expect(view).toEqual({ complete: true, blocks: [left([]), closed([])] });
});

test.for([
  { name: "two windows", open: windows, block: ofWindows },
  { name: "no window", open: [], block: closed([]) },
])("without a Controller, only the windows: $name", async ({ open, block }) => {
  const { installationView, providerUsage, views } = installation();
  installationView.controller = { state: "stopped", end: null, at: null };
  providerUsage.usage = { kind: "windows-only", windows: open };
  expect(await views().quota()).toEqual({
    kind: "read",
    view: {
      complete: true,
      blocks: [stopped, block, note("A cota restante só aparece com o Controlador rodando.")],
    },
  });
});
