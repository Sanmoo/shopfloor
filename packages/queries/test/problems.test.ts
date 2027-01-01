import type { Issue } from "@factory/resources/api/resource-attention";
import { failureMoments } from "@factory/steering/api-test/steering-failures";
import { sampleUnit, sampleWork } from "@factory/steering/api-test/work-situation";
import { expect, test } from "vitest";
import { damaged, failing, installation, note, stopped, table, unavailable } from "./queries.ts";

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
  const contracts = installation();
  const { administrationFailures, installationView, resourceAttention, resourceFailures } =
    contracts;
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
  contracts.workSituation.kept.set("W1", sampleWork({ cycle: 1 }));
  administrationFailures.kept = [{ ...defect, ...notice }];
  const text = "Um processo de agente não comprovou a parada. Encerre o processo na máquina.";
  contracts.executionFailures.kept = {
    failures: [{ ...defect, object: "events/r1/steering", operation: "deliver" }],
    unconfirmed: [{ invocation: "i1", unit: "W2", since: "2026-12-26T08:50:00.000Z", text }],
    unreadable: [{ run: "r2", unit: "W3" }],
  };
  contracts.steeringFailures.kept = {
    failures: [{ ...defect, object: "contest", operation: "choose" }],
    steps: failureMoments["a step stopped"].steps,
    effects: [
      ...failureMoments["GitHub refused an effect"].effects,
      { ...failureMoments["an effect stopped without an answer"].effects[0]!, fact: null },
    ],
    unreadable: failureMoments["the ticket is damaged"].unreadable,
  };
  contracts.engineeringFailures.kept = {
    failures: [{ ...defect, object: "repository/777", operation: "copy" }],
    unreadable: [{ what: "a Mudança", id: "W4" }],
  };

  const [unreadable] = failureMoments["the ticket is damaged"].unreadable;

  const { view } = await contracts.views().problems();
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
            "acme/app#41 w1",
            "2026-12-26 05:40 -03:00",
            "Encerre a Sandbox.",
          ],
        ],
        { next: [null, `factory resource ${id} verify`] },
      ),
      table(
        "Agentes sem fim confirmado",
        ["Invocação", "De quem", "O que fazer", "Desde"],
        [["i1", "W2", text, "2026-12-26 05:50 -03:00"]],
      ),
      table(
        "Tickets e Trabalhos",
        ["O quê", "O que parou", "Desde", "Motivo"],
        [
          [
            "acme/app#41 w2",
            "pedir a Vaga",
            "2026-12-26 03:10 -03:00",
            "pedir a Vaga parou: a identidade já foi usada com outro conteúdo",
          ],
          [
            "acme/app#41",
            "Aviso",
            "2026-12-26 03:10 -03:00",
            "o GitHub recusou: Resource not accessible by integration",
          ],
          ["acme/app#41", "Aviso", "2026-12-26 03:10 -03:00", "—"],
        ],
        { next: Array.from({ length: 3 }, () => "factory ticket 'acme/app#41' check") },
      ),
      table(
        "Registros estragados",
        ["O quê", "Identidade"],
        [
          ["a Sandbox", "S2"],
          ["a Imagem", "I1"],
          ["a Execução do processo", "r2"],
          ["a Mudança", "W4"],
          ["o Ticket `acme/app#41`", "github:1:41"],
        ],
        {
          next: [
            null,
            null,
            "factory work W3",
            "factory work W4",
            unreadable.units.map((unit) => `factory work ${unit}`),
          ],
        },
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
        [
          "Execução",
          "events/r1/steering",
          "deliver",
          "6",
          "2026-12-26 07:15 -03:00",
          "Error: broken",
        ],
        ["Engenharia", "repository/777", "copy", "6", "2026-12-26 07:15 -03:00", "Error: broken"],
        ["Condução", "contest", "choose", "6", "2026-12-26 07:15 -03:00", "Error: broken"],
      ),
      note("Consulte o registro do Controlador. Depois da correção, a Factory tenta sozinha."),
    ],
  });
});

test("without Steering, a Work goes by its unit, and the view is not whole", async () => {
  const { executionFailures, logged, views } = installation();
  const one = { unit: sampleUnit, since: "2026-12-26T08:50:00.000Z", text: "Encerre." };
  executionFailures.kept = {
    failures: [],
    unconfirmed: [
      { ...one, invocation: "i1" },
      { ...one, invocation: "i2" },
    ],
    unreadable: [],
  };
  const { view } = await views(failing["work-situation.read"]).problems();
  const rest = [sampleUnit, "Encerre.", "2026-12-26 05:50 -03:00"];
  expect(view).toEqual({
    complete: false,
    blocks: [
      table(
        "Agentes sem fim confirmado",
        ["Invocação", "De quem", "O que fazer", "Desde"],
        [
          ["i1", ...rest],
          ["i2", ...rest],
        ],
      ),
      unavailable("Condução"),
    ],
  });
  // Each Work is read once.
  expect(logged).toHaveLength(1);
});

test("with the records closed, no line that they refuse", async () => {
  const { installationView, steeringFailures, views } = installation();
  installationView.closedAt = "2026-12-26T18:00:00.000Z";
  steeringFailures.kept = {
    ...steeringFailures.kept,
    ...failureMoments["GitHub refused an effect"],
  };
  const { view } = await views().problems();
  expect(JSON.stringify(view)).toContain("Resource not accessible by integration");
  expect(JSON.stringify(view)).not.toContain("check");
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

const broken = failureMoments["something broke five times, and a Work waits for it"];
const ticketOf41 = failureMoments["the ticket is damaged"].unreadable[0];
test.for<{
  name: string;
  given: (contracts: ReturnType<typeof installation>) => void;
  heading: string;
  said: string;
}>([
  {
    name: "a defect that holds a step of a Work, which `check` does not try again",
    given: ({ steeringFailures }) => {
      const { kept } = steeringFailures;
      const failures = [{ ...defect, object: `work/${sampleUnit}`, operation: "evaluate" }];
      steeringFailures.kept = { ...kept, failures, steps: broken.steps };
    },
    heading: "Defeitos da Factory",
    said: `work/${sampleUnit} (acme/app#41 w2)`,
  },
  {
    name: "a damaged ticket, without which nobody plans its Work",
    given: ({ steeringFailures }) => {
      const { kept } = steeringFailures;
      const failures = [{ ...defect, object: `work/${ticketOf41.units[1]}`, operation: "plan" }];
      steeringFailures.kept = { ...kept, failures, unreadable: [ticketOf41] };
    },
    heading: "Registros estragados",
    said: ticketOf41.what,
  },
  {
    name: "a damaged Sandbox, which nobody plans",
    given: ({ resourceFailures }) => {
      const failures = [{ ...defect, operation: "plan" }];
      resourceFailures.kept = { failures, unreadable: [{ what: "a Sandbox", id }] };
    },
    heading: "Registros estragados",
    said: "a Sandbox",
  },
  {
    name: "a damaged Change, which its Work cannot read",
    given: ({ engineeringFailures, steeringFailures }) => {
      const { kept } = steeringFailures;
      const fact = {
        code: "refused",
        text: "ler a Mudança não deu: outro módulo não consegue ler o registro deste Trabalho",
      };
      steeringFailures.kept = { ...kept, steps: [{ ...broken.steps[0]!, fact }] };
      const unreadable = [{ what: "a Mudança", id: sampleUnit }];
      engineeringFailures.kept = { failures: [], unreadable };
    },
    heading: "Registros estragados",
    said: "a Mudança",
  },
  {
    name: "a reading of the pull request that breaks, which only its Work knows",
    given: ({ steeringFailures }) => {
      const { kept } = steeringFailures;
      steeringFailures.kept = { ...kept, steps: [{ ...broken.steps[0]!, step: "integration" }] };
    },
    heading: "Tickets e Trabalhos",
    said: "factory ticket 'acme/app#41' check",
  },
  {
    name: "a plan that breaks with a record that can be read",
    given: ({ resourceFailures }) => {
      resourceFailures.kept = { failures: [{ ...defect, operation: "plan" }], unreadable: [] };
    },
    heading: "Defeitos da Factory",
    said: `resource/${id}`,
  },
  {
    name: "a Change that can be read, and that Engineering refuses",
    given: ({ steeringFailures }) => {
      const { kept } = steeringFailures;
      const fact = { code: "refused", text: "ler a Mudança foi recusado: unknown-unit" };
      steeringFailures.kept = { ...kept, steps: [{ ...broken.steps[0]!, fact }] };
    },
    heading: "Tickets e Trabalhos",
    said: "unknown-unit",
  },
])("told and counted once: $name", async ({ given, heading, said }) => {
  const contracts = installation();
  given(contracts);
  const { blocks } = (await contracts.views().problems()).view;
  const tables = blocks.filter(({ kind }) => kind === "table");
  expect(tables).toMatchObject([{ heading, rows: [{}] }]);
  expect(JSON.stringify(tables)).toContain(said);
  const { view } = await contracts.views().status();
  expect(JSON.stringify(view)).toContain("1 problema na Instalação");
});

test("only one thing stopped: it never says that nothing did", async () => {
  const issue = installation();
  issue.resourceAttention.kept = [silent];
  const record = installation();
  record.resourceFailures.kept = { failures: [], unreadable: [{ what: "a Imagem", id: "I1" }] };
  const agent = installation();
  const since = "2026-12-26T08:50:00.000Z";
  agent.executionFailures.kept = {
    failures: [],
    unconfirmed: [{ invocation: "i1", unit: "W2", since, text: "Encerre o processo." }],
    unreadable: [],
  };
  const step = installation();
  step.steeringFailures.kept = {
    ...step.steeringFailures.kept,
    ...failureMoments["a step stopped"],
  };
  for (const { views } of [issue, record, agent, step]) {
    expect((await views().problems()).view.blocks).not.toContainEqual(note("Nada parou."));
  }
});
