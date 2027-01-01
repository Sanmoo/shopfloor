import type { ControllerState } from "@factory/administration/api/installation-view";
import type { Declared } from "@factory/administration/api/configuration-view";
import { failureMoments } from "@factory/steering/api-test/steering-failures";
import { describe, expect, test } from "vitest";
import {
  c1,
  facts,
  installation,
  nothingWaits as nothing,
  stopped,
  table,
  waiting,
} from "./queries.ts";

const start = (controller: string) =>
  facts(null, { Release: "0.1.0", Controlador: controller, Vagas: "0 de 1" });
const appliedNow = `acme/factory-definition@${c1}, desde 2026-12-26 07:00 -03:00`;
const inForce = facts("Instalação", { Configuração: "revisão 2", Definição: appliedNow });

test("nothing waits for a person", async () => {
  const { views } = installation();
  expect(await views().status()).toEqual({
    kind: "read",
    view: {
      complete: true,
      blocks: [start("rodando desde 2026-12-25 22:12 -03:00"), nothing, inForce],
    },
  });
});

test("the stop in course, with who did not confirm", async () => {
  const { installationView, views } = installation();
  const item = (subject: string, cause: string, action: string) => ({ subject, cause, action });
  installationView.controller = {
    state: "stopping",
    since: "2026-12-26T12:00:00.000Z",
    waiting: [
      {
        participant: "resources",
        answer: "pending",
        items: [
          item("Sandbox S3", "o provedor não confirmou o fim", "Espere."),
          item("Sandbox S4", "ainda em uso", "Encerre-a."),
        ],
        reason: null,
      },
      { participant: "execution", answer: "inconclusive", items: [], reason: "o banco não abre" },
      { participant: "engineering", answer: "not-asked", items: [], reason: null },
      { participant: "another", answer: "not-asked", items: [], reason: null },
    ],
  };
  const { view } = await views().status();
  expect(view).toEqual({
    complete: true,
    blocks: [
      start("parando desde 2026-12-26 09:00 -03:00"),
      table(
        "Parada",
        ["Contexto", "Situação", "O quê", "O que fazer"],
        [
          ["Recursos", "falta", "Sandbox S3: o provedor não confirmou o fim", "Espere."],
          ["Recursos", "falta", "Sandbox S4: ainda em uso", "Encerre-a."],
          ["Execução", "sem conclusão", "o banco não abre", "—"],
          ["Engenharia", "ainda não respondeu", "—", "—"],
          ["another", "ainda não respondeu", "—", "—"],
        ],
      ),
      nothing,
      inForce,
    ],
  });
});

describe("without a Controller", () => {
  test.for<{ controller: ControllerState & { state: "stopped" }; said: string }>([
    {
      controller: { state: "stopped", end: "confirmed", at: "2026-12-26T12:05:00.000Z" },
      said: "parado desde 2026-12-26 09:05 -03:00",
    },
    {
      controller: { state: "stopped", end: "crash", at: null },
      said: "parado: caiu na última vez",
    },
    { controller: { state: "stopped", end: null, at: null }, said: "nunca partiu" },
  ])("$said", async ({ controller, said }) => {
    const { installationView, views } = installation();
    installationView.controller = controller;
    const { view } = await views().status();
    const next = { Controlador: ["factory run"] };
    const begin = facts(null, { Release: "0.1.0", Controlador: said, Vagas: "0 de 1" }, next);
    expect(view).toEqual({ complete: true, blocks: [stopped, begin, nothing, inForce] });
  });

  test("with the records closed, no line that they refuse", async () => {
    const { configurationView, definitionStatus, installationView, views } = installation();
    installationView.controller = { state: "stopped", end: null, at: null };
    definitionStatus.applied = { ...definitionStatus.applied!, intact: false };
    installationView.closedAt = "2026-12-26T18:00:00.000Z";
    const declared: Declared = { state: "not-applied", changes: [] };
    configurationView.viewed = { ...configurationView.viewed, declared };
    const { view } = await views().status();
    const begin = facts(null, {
      Release: "0.1.0",
      Controlador: "nunca partiu",
      Registros: "encerrados desde 2026-12-26 15:00 -03:00",
      Vagas: "0 de 1",
    });
    expect(view.blocks).toEqual([stopped, begin, nothing, inForce]);
  });
});

describe("the Configuration waits for a person", () => {
  const unreadable: Declared = { state: "unreadable", reason: "o arquivo não existe" };
  test.for<{ name: string; hasRevision: boolean; declared: Declared; said: string }>([
    {
      name: "no revision",
      hasRevision: false,
      declared: { state: "not-applied", changes: [] },
      said: "o `config.yaml` não foi aplicado",
    },
    {
      name: "a file with something else",
      hasRevision: true,
      declared: { state: "not-applied", changes: [] },
      said: "o `config.yaml` não foi aplicado",
    },
    {
      name: "a file that cannot be read",
      hasRevision: true,
      declared: unreadable,
      said: "o `config.yaml` não pode ser lido",
    },
  ])("$name", async ({ hasRevision, declared, said }) => {
    const { configurationView, views } = installation();
    const { viewed } = configurationView;
    configurationView.viewed = {
      ...viewed,
      revision: hasRevision ? viewed.revision : null,
      declared,
    };
    const { view } = await views().status();
    expect(view.blocks.slice(1)).toEqual([
      table("Espera uma pessoa", waiting, [["Configuração", said, "—"]], {
        main: "Situação",
        empty: "Nada espera uma pessoa.",
        next: ["factory config check"],
      }),
      facts("Instalação", {
        Configuração: hasRevision ? "revisão 2" : "nenhuma",
        Definição: appliedNow,
      }),
    ]);
  });
});

describe("the Definition waits for a person", () => {
  const source = {
    source: "acme/factory-definition",
    triedAt: "2026-12-26T11:00:00.000Z",
    commit: null,
    problem: "O `git` não terminou em 60 segundos.",
    lastReadAt: null,
  };
  const check = "factory definition check";
  const none = ["não há Definição aplicada", check];
  const unread = ["a fonte da Definição não pode ser lida", "factory definition"];

  test.for<{
    name: string;
    given: (contracts: ReturnType<typeof installation>["definitionStatus"]) => void;
    said: string[][];
    current?: string;
  }>([
    {
      name: "nobody applied one",
      given: (status) => (status.applied = null),
      said: [none],
      current: "nenhuma",
    },
    {
      name: "the source cannot be read",
      given: (status) => (status.source = source),
      said: [unread],
    },
    {
      name: "nobody applied one, and the source cannot be read",
      given: (status) => Object.assign(status, { applied: null, source }),
      said: [none, unread],
      current: "nenhuma",
    },
    {
      name: "a damaged copy",
      given: (status) => (status.applied = { ...status.applied!, intact: false }),
      said: [["a cópia da Definição aplicada está estragada", `${check} ${c1}`]],
    },
  ])("$name", async ({ given, said, current = appliedNow }) => {
    const { configurationView, definitionStatus, views } = installation();
    given(definitionStatus);
    // It comes after the Configuration.
    const declared: Declared = { state: "not-applied", changes: [] };
    configurationView.viewed = { ...configurationView.viewed, declared };
    const { view } = await views().status();
    const rows = [
      ["Configuração", "o `config.yaml` não foi aplicado", "—"],
      ...said.map(([situation]) => ["Definição", situation!, "—"]),
    ];
    const next = ["factory config check", ...said.map(([, line]) => line!)];
    expect(view).toEqual({
      complete: true,
      blocks: [
        start("rodando desde 2026-12-25 22:12 -03:00"),
        table("Espera uma pessoa", waiting, rows, {
          main: "Situação",
          empty: "Nada espera uma pessoa.",
          next,
        }),
        facts("Instalação", { Configuração: "revisão 2", Definição: current }),
      ],
    });
  });
});

describe("Resources", () => {
  const reason = (text: string) => ({ code: "use-open", text }) as const;
  const slot = {
    owner: { type: "work", unit: "W1" },
    provider: "main",
    since: "2026-12-26T09:51:00.000Z",
  } as const;
  const defect = {
    object: "resource/S1",
    operation: "end",
    times: 6,
    firstAt: "2026-12-26T10:00:00.000Z",
    nextAt: "2026-12-26T10:15:00.000Z",
    message: "Error: broken",
    exhausted: true,
  };

  test("the slots that are taken, and what each one misses", async () => {
    const { slotOccupation, views } = installation();
    const missing = [reason("Execução ainda usa a Sandbox."), reason("Falta guardar.")];
    slotOccupation.kept = {
      total: { limit: 1, taken: 2 },
      slots: [
        { ...slot, state: "granted", waiting: [] },
        { ...slot, state: "ending", waiting: missing },
      ],
    };
    const { view } = await views().status();
    const now = "rodando desde 2026-12-25 22:12 -03:00";
    expect(view).toEqual({
      complete: true,
      blocks: [
        facts(null, { Release: "0.1.0", Controlador: now, Vagas: "2 de 1" }),
        nothing,
        table(
          "Vagas ocupadas",
          ["Para quem", "Provedor", "Situação", "Desde", "O que falta para soltar"],
          [
            ["W1", "main", "em uso", "2026-12-26 06:51 -03:00", "—"],
            [
              "W1",
              "main",
              "em encerramento",
              "2026-12-26 06:51 -03:00",
              "Execução ainda usa a Sandbox. Falta guardar.",
            ],
          ],
        ),
        inForce,
      ],
    });
  });

  type Contracts = ReturnType<typeof installation>;
  const issue: Contracts["resourceAttention"]["kept"][number] = {
    code: "sandbox-creation-blocked",
    owner: null,
    message: "m",
    action: "a",
    since: slot.since,
    target: null,
  };
  const unreadable = [{ what: "a Sandbox", id: "S1" }];
  const unconfirmed = [{ invocation: "i1", unit: "W1", since: slot.since, text: "t" }];
  test.for<{ name: string; given: (contracts: Contracts) => void; said: string | null }>([
    {
      name: "one that only the team solves",
      given: ({ resourceAttention }) => (resourceAttention.kept = [issue]),
      said: "1 problema na Instalação",
    },
    {
      name: "a damaged record",
      given: ({ resourceFailures }) => (resourceFailures.kept = { failures: [], unreadable }),
      said: "1 problema na Instalação",
    },
    {
      name: "an agent whose end nobody proved",
      given: ({ executionFailures }) =>
        (executionFailures.kept = { failures: [], unconfirmed, unreadable: [] }),
      said: "1 problema na Instalação",
    },
    {
      name: "a defect that the Factory still repeats",
      given: ({ administrationFailures }) =>
        (administrationFailures.kept = [{ ...defect, exhausted: false }]),
      said: null,
    },
    {
      name: "a step that a defect holds, which is one of the defects",
      given: ({ steeringFailures }) =>
        (steeringFailures.kept = {
          ...steeringFailures.kept,
          ...failureMoments["something broke five times, and a Work waits for it"],
          failures: [defect],
        }),
      said: "1 problema na Instalação",
    },
    {
      name: "all of them, also with the records closed",
      given(contracts) {
        const { administrationFailures, resourceAttention, resourceFailures } = contracts;
        contracts.installationView.closedAt = "2026-12-26T18:00:00.000Z";
        administrationFailures.kept = [defect];
        resourceAttention.kept = [issue];
        contracts.executionFailures.kept = {
          failures: [defect],
          unconfirmed,
          unreadable: [{ run: "r1", unit: "W1" }],
        };
        resourceFailures.kept = { failures: [defect, { ...defect, exhausted: false }], unreadable };
        contracts.steeringFailures.kept = {
          failures: [defect],
          ...failureMoments["a step stopped"],
          effects: [{ ...failureMoments["GitHub refused an effect"].effects[0]!, fact: null }],
          ...failureMoments["the ticket is damaged"],
        };
      },
      said: "11 problemas na Instalação",
    },
  ])("the problems: $name", async ({ given, said }) => {
    const contracts = installation();
    given(contracts);
    const { view } = await contracts.views().status();
    const rows = said === null ? [] : [["Problemas", said, "—"]];
    expect(view.complete).toBe(true);
    expect(view.blocks.slice(1)).toEqual([
      table("Espera uma pessoa", waiting, rows, {
        main: "Situação",
        empty: "Nada espera uma pessoa.",
        next: ["factory problem"],
      }),
      inForce,
    ]);
  });
});
