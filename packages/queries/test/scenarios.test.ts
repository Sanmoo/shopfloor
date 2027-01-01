import { sampleChange } from "@factory/engineering/api-test/change-situation";
import {
  sampleUnit,
  sampleWorks,
  sampleWorkSummary,
  workMoments,
} from "@factory/steering/api-test/work-situation";
import { expect, test } from "vitest";
import { facts, installation, nothingWaits, stopped, table, waiting } from "./queries.ts";

test("another time zone: the next view uses it, and what another context wrote stays", async () => {
  const { installationView, timeZone, views } = installation();
  const reason = "sem resposta até 2026-12-26 10:00 UTC";
  installationView.controller = {
    state: "stopping",
    since: "2026-12-26T10:00:00.000Z",
    waiting: [{ participant: "resources", answer: "inconclusive", items: [], reason }],
  };
  const shown = async () => (await views().status()).view.blocks;
  const startAt = (instant: string) =>
    facts(null, { Release: "0.1.0", Controlador: `parando desde ${instant}`, Vagas: "0 de 1" });

  const before = await shown();
  timeZone.values = { timeZone: "UTC" };
  const after = await shown();
  expect(before[0]).toEqual(startAt("2026-12-26 07:00 -03:00"));
  expect(after[0]).toEqual(startAt("2026-12-26 10:00 UTC"));
  expect(JSON.stringify(after[1])).toContain(reason);
  // The last one says since when the Definition is applied.
  expect(after.slice(1, -1)).toEqual(before.slice(1, -1));
});

test("the Controller is stopped: the pull request goes with when it was read", async () => {
  const { changeSituation, installationView, views } = installation();
  changeSituation.kept.set(sampleUnit, sampleChange({ readAt: "2026-12-26T11:59:00.000Z" }));
  installationView.controller = {
    state: "stopped",
    end: "confirmed",
    at: "2026-12-26T12:00:00.000Z",
  };
  const answer = await views().work({ unit: sampleUnit });
  if (answer.kind !== "read") throw new Error(answer.text);
  const [first, start] = answer.view.blocks;
  expect(first).toEqual(stopped);
  const read = "#7, aberto, lido em 2026-12-26 08:59 -03:00";
  expect(JSON.stringify(start)).toContain(`"PR","value":{"text":"${read}"`);
});

test("an activity reached its limit: its Work waits for a person, with the line that gives it more", async () => {
  const { views, workSituation } = installation();
  const work = sampleWorkSummary();
  Object.assign(workSituation.lists, { active: [work], "needs-person": [work] });
  const { blocks } = (await views().status()).view;
  expect(blocks.slice(1, -1)).toEqual([
    table(
      "Espera uma pessoa",
      waiting,
      [
        [
          "acme/app#41 w2",
          "a1: A atividade `implement` chegou ao limite de tempo",
          "2026-12-26 03:10 -03:00",
        ],
      ],
      {
        main: "Situação",
        empty: "Nada espera uma pessoa.",
        next: ["factory ticket acme/app#41 a1 resume minutes <n>"],
      },
    ),
  ]);
});

test("a Work was canceled with the disk full: it waits for a person, holds its slot, and is over", async () => {
  const { slotOccupation, views, workSituation } = installation();
  const canceled = sampleWorks.ended[0]!;
  Object.assign(workSituation.lists, { ended: [canceled], "needs-person": [canceled] });
  const text = "O progresso ainda não está guardado.";
  slotOccupation.kept = {
    total: { limit: 1, taken: 1 },
    slots: [
      {
        owner: { type: "work", unit: canceled.unit },
        provider: "main",
        state: "ending",
        since: "2026-12-26T05:00:00.000Z",
        waiting: [{ code: "preservation-open", text }],
      },
    ],
  };
  const { blocks } = (await views().status()).view;
  const at = "2026-12-26 02:00 -03:00";
  expect(blocks.slice(1, -1)).toEqual([
    table(
      "Espera uma pessoa",
      waiting,
      [["acme/app#45 w1", "encerrado, com progresso por guardar: segura a Vaga", at]],
      {
        main: "Situação",
        empty: "Nada espera uma pessoa.",
        next: [["factory ticket 'acme/app#45' check", "factory ticket 'acme/app#45' w1 discard"]],
      },
    ),
    table(
      "Encerrados",
      ["O quê", "Desfecho", "Fim"],
      [["acme/app#45 w1", "cancelado, com progresso por guardar", at]],
      { main: "Desfecho" },
    ),
    table(
      "Vagas ocupadas",
      ["Para quem", "Provedor", "Situação", "Desde", "O que falta para soltar"],
      [["acme/app#45 w1", "main", "em encerramento", at, text]],
    ),
  ]);
});

test("the quota of the model is over: the Works wait for it, and nothing waits for a person", async () => {
  const { views, workSituation } = installation();
  const { status } = workMoments["it waits for the quota"];
  const waitingFor = (work: (typeof sampleWorks.active)[0]) => ({
    ...work,
    status,
    queue: null,
    notices: [],
  });
  workSituation.lists.active = sampleWorks.active.slice(0, 2).map(waitingFor);
  const { blocks } = (await views().status()).view;
  const row = ["espera a cota do modelo até 2026-12-26 12:00 UTC", "2026-12-26 03:10 -03:00"];
  expect(blocks.slice(1, -1)).toEqual([
    nothingWaits,
    table(
      "Na fila ou esperando",
      waiting,
      [
        ["acme/app#44 w1", ...row],
        ["acme/app#41 w2", ...row],
      ],
      { main: "Situação" },
    ),
  ]);
});
