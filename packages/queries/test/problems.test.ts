import type { Issue } from "@factory/resources/api/resource-attention";
import { expect, test } from "vitest";
import { damaged, installation, note, stopped, table } from "./queries.ts";

const id = "5c1e7f0a-3b52-4a7e-9d0c-6f1b2e8a4d10";
const defect = {
  object: `resource/${id}`,
  operation: "end",
  times: 6,
  firstAt: "2026-12-26T10:00:00.000Z",
  nextAt: "2026-12-26T10:15:00.000Z",
  message: "Error: broken",
  exhausted: true,
};
const defects = (...rows: string[][]) =>
  table(
    "Defeitos da Factory",
    ["Contexto", "O quê", "Operação", "Vezes", "Próxima tentativa", "Mensagem"],
    rows,
  );

const silent: Issue = {
  code: "sandbox-creation-blocked",
  owner: null,
  message: "O Provedor main não responde.",
  action: "Veja se ele está fora do ar.",
  since: "2026-12-26T08:30:00.000Z",
  target: null,
};

test("nothing stopped", async () => {
  const { views } = installation();
  expect(await views().problems()).toEqual({
    kind: "read",
    view: { complete: true, blocks: [note("Nada parou.")] },
  });
});

test("everything that may stop, each with what solves it, without a Controller", async () => {
  const { administrationFailures, installationView, resourceAttention, resourceFailures, views } =
    installation();
  installationView.controller = { state: "stopped", end: null, at: null };
  resourceAttention.kept = [
    silent,
    {
      code: "sandbox-cessation-unconfirmed",
      owner: { type: "work", unit: "W1" },
      message: "Uma Sandbox pode continuar ligada.",
      action: "Encerre a Sandbox.",
      since: "2026-12-26T08:40:00.000Z",
      target: { type: "resource", id },
    },
  ];
  resourceFailures.kept = {
    failures: [defect],
    unreadable: [
      { what: "a Sandbox", id: "S2" },
      { what: "a Imagem", id: "I1" },
    ],
  };
  const notice = { object: "changes/resources", operation: "announce", times: 1, exhausted: false };
  administrationFailures.kept = [{ ...defect, ...notice }];

  const { view } = await views().problems();
  expect(view).toEqual({
    // The issues of a damaged record cannot be known.
    complete: false,
    blocks: [
      stopped,
      table(
        "Recursos",
        ["O que houve", "De quem", "Desde", "O que fazer"],
        [
          [
            "O Provedor main não responde.",
            "—",
            "2026-12-26 05:30 -03:00",
            "Veja se ele está fora do ar.",
          ],
          [
            "Uma Sandbox pode continuar ligada.",
            "W1",
            "2026-12-26 05:40 -03:00",
            "Encerre a Sandbox.",
          ],
        ],
        { next: [null, `factory resource ${id} verify`] },
      ),
      table(
        "Registros estragados",
        ["O quê", "Identidade"],
        [
          ["a Sandbox", "S2"],
          ["a Imagem", "I1"],
        ],
      ),
      damaged("Siga «Registro estragado», no guia de instalação."),
      defects(
        [
          "Administração",
          "changes/resources",
          "announce",
          "1",
          "2026-12-26 07:15 -03:00",
          "Error: broken",
        ],
        ["Recursos", `resource/${id}`, "end", "6", "2026-12-26 07:15 -03:00", "Error: broken"],
      ),
      note("Consulte o registro do Controlador. Depois da correção, a Factory tenta sozinha."),
    ],
  });
});

test("a defect that the Factory still repeats asks for nobody", async () => {
  const { resourceFailures, views } = installation();
  const failures = [{ ...defect, times: 2, exhausted: false }];
  resourceFailures.kept = { failures, unreadable: [] };
  const { view } = await views().problems();
  const row = [
    "Recursos",
    `resource/${id}`,
    "end",
    "2",
    "2026-12-26 07:15 -03:00",
    "Error: broken",
  ];
  expect(view).toEqual({ complete: true, blocks: [defects(row)] });
});

test("only one thing of Resources stopped: it never says that nothing did", async () => {
  const issue = installation();
  issue.resourceAttention.kept = [silent];
  const record = installation();
  record.resourceFailures.kept = { failures: [], unreadable: [{ what: "a Imagem", id: "I1" }] };
  for (const { views } of [issue, record]) {
    expect((await views().problems()).view.blocks).not.toContainEqual(note("Nada parou."));
  }
});
