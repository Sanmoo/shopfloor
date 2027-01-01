import {
  sampleTicket,
  sampleTicketList,
  ticketMoments,
} from "@factory/steering/api-test/ticket-situation";
import {
  sampleWorkSummary,
  sampleWorks,
  workMoments,
} from "@factory/steering/api-test/work-situation";
import type { WorkSummary } from "@factory/steering/api/work-situation";
import { describe, expect, test, vi } from "vitest";
import {
  c1,
  damaged,
  facts,
  failing,
  gathered,
  installation,
  note,
  nothingWaits,
  table,
  unavailable,
  waiting,
} from "./queries.ts";

const at = (time: string) => `2026-12-26 ${time} -03:00`;
const waits = (...rows: (readonly [row: string[], next: string | string[]])[]) =>
  table(
    "Espera uma pessoa",
    waiting,
    rows.map(([row]) => row),
    {
      main: "Situação",
      empty: "Nada espera uma pessoa.",
      next: rows.map(([, next]) => next),
    },
  );
const goingOn = (...rows: string[][]) => table("Em andamento", waiting, rows, { main: "Situação" });
const inQueue = (...rows: string[][]) =>
  table("Na fila ou esperando", waiting, rows, { main: "Situação" });
const ended = (...rows: string[][]) =>
  table("Encerrados", ["O quê", "Desfecho", "Fim"], rows, { main: "Desfecho" });
const taken = (...rows: string[][]) =>
  table(
    "Vagas ocupadas",
    ["Para quem", "Provedor", "Situação", "Desde", "O que falta para soltar"],
    rows,
  );
const atWork = { status: workMoments["its agent works"].status, queue: null };
/** In the queue, or at work. */
const another = (number: number, other: Partial<WorkSummary> = {}): WorkSummary => ({
  ...sampleWorks.active[0]!,
  unit: `0000000${number}-0000-4000-8000-000000000000`,
  ticket: { ...sampleTicket().ticket, reference: `acme/app#${number}` },
  ...other,
});
/** An Installation with only these Works. */
function having(lists: Partial<Record<keyof typeof sampleWorks, readonly WorkSummary[]>>) {
  const contracts = installation();
  Object.assign(contracts.workSituation.lists, lists);
  return contracts;
}

test("with something in every block", async () => {
  const contracts = gathered();
  const { configurationView, definitionStatus, resourceFailures, slotOccupation } = contracts;
  const { ticketSituation, workSituation } = contracts;
  const [running, retained] = [another(46, atWork), sampleWorks.ended[0]!];
  workSituation.lists.active = [...sampleWorks.active, running];
  const declared = { state: "not-applied", changes: [] } as const;
  configurationView.viewed = { ...configurationView.viewed, declared };
  definitionStatus.applied = { ...definitionStatus.applied!, intact: false };
  resourceFailures.kept = { failures: [], unreadable: [{ what: "a Imagem", id: "I1" }] };
  ticketSituation.sources = sampleTicketList().sources.slice(0, 1);
  ticketSituation.tickets = [sampleTicket(ticketMoments["it was refused"])];
  const slot = { provider: "main", since: "2026-12-26T09:51:00.000Z" };
  slotOccupation.kept = {
    total: { limit: 3, taken: 3 },
    slots: [
      { ...slot, owner: { type: "work", unit: running.unit }, state: "granted", waiting: [] },
      {
        ...slot,
        owner: { type: "work", unit: retained.unit },
        state: "ending",
        waiting: [{ code: "preservation-open", text: "O progresso ainda não está guardado." }],
      },
      { ...slot, owner: { type: "work", unit: "W9" }, state: "granted", waiting: [] },
    ],
  };
  const [{ text, howToRetry }] = ticketMoments["it was refused"].refusals;

  expect(await contracts.views().status()).toEqual({
    kind: "read",
    view: {
      complete: true,
      blocks: [
        facts(null, {
          Release: "0.1.0",
          Controlador: "rodando desde 2026-12-25 22:12 -03:00",
          Vagas: "3 de 3",
          "Fontes lidas em": at("04:03"),
        }),
        facts("Instalação", {
          Configuração: "revisão 2",
          Definição: `acme/factory-definition@${c1}, desde ${at("07:00")}`,
        }),
        ended(
          ["acme/app#45 w1", "cancelado, com progresso por guardar", at("02:00")],
          ["acme/app#41 w1", "cancelado", "2026-12-25 12:00 -03:00"],
          ["acme/app#39 w1", "entregue", "2026-12-25 06:00 -03:00"],
        ),
        taken(
          [
            "acme/app#45 w1",
            "main",
            "em encerramento",
            at("06:51"),
            "O progresso ainda não está guardado.",
          ],
          // Steering does not know this one.
          ["W9", "main", "em uso", at("06:51"), "—"],
        ),
        inQueue(["acme/app#44 w1", "na fila: não há Vaga livre", at("01:00")]),
        goingOn(["acme/app#46 w1", "em execução", at("01:10")]),
        {
          ...waits(
            [["Configuração", "o `config.yaml` não foi aplicado", "—"], "factory config check"],
            [
              ["Definição", "a cópia da Definição aplicada está estragada", "—"],
              `factory definition check ${c1}`,
            ],
            [["Problemas", "1 problema na Instalação", "—"], "factory problem"],
            [
              [
                "acme/app#45 w1",
                "encerrado, com progresso por guardar: segura a Vaga",
                at("02:00"),
              ],
              ["factory ticket 'acme/app#45' check", "factory ticket 'acme/app#45' w1 discard"],
            ],
            [
              ["acme/app#42 w1", "interrompido", at("02:30")],
              "factory ticket 'acme/app#42' resume",
            ],
            [
              ["acme/app#43 w1", "espera a revisão do PR #9", at("03:00")],
              "https://github.com/acme/app/pull/9",
            ],
            [
              [
                "acme/app#41 w2",
                "a1: A atividade `implement` chegou ao limite de tempo",
                at("03:10"),
              ],
              "factory ticket 'acme/app#41' a1 resume minutes <n>",
            ],
          ),
          empty: null,
        },
        table(
          null,
          ["Ticket recusado", "Desde", "Motivo"],
          [["acme/app#41", at("01:01"), `${text} ${howToRetry}`]],
        ),
      ],
    },
  });
});

describe("a Work that waits for a person", () => {
  const ticket = "factory ticket 'acme/app#41'";
  const [notice] = sampleWorkSummary().notices;
  const later = { ...notice!, notice: "a2", openedAt: "2026-12-26T06:20:00.000Z" };
  const { status } = workMoments["it waits for the review"];
  test.for<{ name: string; work: Partial<WorkSummary>; said: string; next: string }>([
    {
      name: "the oldest of its notices, and how many more ask for one",
      work: { notices: [later, notice!, { ...later, who: "nobody" }] },
      said: `a1: ${notice!.title} (e mais 1 Aviso)`,
      next: notice!.acts[0]!,
    },
    {
      name: "a notice with two others",
      work: { notices: [notice!, later, later] },
      said: `a1: ${notice!.title} (e mais 2 Avisos)`,
      next: notice!.acts[0]!,
    },
    {
      name: "a notice that no command mentions, and that takes none",
      work: { notices: [{ ...notice!, notice: null, acts: [] }] },
      said: notice!.title,
      next: ticket,
    },
    {
      name: "a review whose pull request nobody knows",
      work: { status: status!, notices: [], pullRequest: null },
      said: "espera a revisão do PR",
      next: ticket,
    },
  ])("$name", async ({ work, said, next }) => {
    const { views } = having({ "needs-person": [sampleWorkSummary(work)] });
    const { view } = await views().status();
    expect(view.blocks.at(-1)).toEqual(waits([["acme/app#41 w2", said, at("03:10")], next]));
  });
});

test("the ones that go on, also with somebody to wait for, and only the first 10 of the queue", async () => {
  const running = another(1, { ...atWork, notices: sampleWorkSummary().notices });
  const canceling = another(2, { ...atWork, status: workMoments["it is being canceled"].status });
  const queue = (length: number) => Array.from({ length }, (_, index) => another(10 + index));
  const shown = async (length: number) => {
    const active = [running, ...queue(length), canceling];
    const { view } = await having({ active, "needs-person": [running] })
      .views()
      .status();
    return view.blocks.slice(2, -1);
  };
  const going = goingOn(
    ["acme/app#1 w1", "em execução", at("01:10")],
    ["acme/app#2 w1", "cancelando", at("04:00")],
  );
  const first = inQueue(
    ...queue(10).map(({ ticket }) => [
      `${ticket.reference} w1`,
      "na fila: não há Vaga livre",
      at("01:00"),
    ]),
  );
  expect(await shown(10)).toEqual([first, going]);
  expect(await shown(11)).toEqual([
    first,
    note("E mais 1. Para ver todos: `factory work`."),
    going,
  ]);
});

test("only the last 3 that ended, and the name of an older one that still holds a slot", async () => {
  const over = (number: number) =>
    another(number, { outcome: sampleWorks.ended[2]!.outcome, queue: null });
  const shown = async (...works: readonly WorkSummary[]) => {
    const contracts = having({ ended: works });
    const owner = { type: "work", unit: works.at(-1)!.unit } as const;
    const since = "2026-12-26T09:51:00.000Z";
    const slot = { owner, provider: "main", since, state: "ending", waiting: [] } as const;
    contracts.slotOccupation.kept = { total: { limit: 1, taken: 1 }, slots: [slot] };
    return (await contracts.views().status()).view.blocks.slice(2, -1);
  };
  const rows = [1, 2, 3].map((number) => [
    `acme/app#${number} w1`,
    "entregue",
    "2026-12-25 06:00 -03:00",
  ]);
  const holding = (name: string) => taken([name, "main", "em encerramento", at("06:51"), "—"]);
  expect(await shown(over(1), over(2), over(3))).toEqual([
    ended(...rows),
    holding("acme/app#3 w1"),
  ]);
  expect(await shown(over(1), over(2), over(3), over(4))).toEqual([
    ended(...rows),
    note("Para ver todos: `factory work --ended`."),
    holding("acme/app#4 w1"),
  ]);
});

test("of the Works at work, only the slot that is ending", async () => {
  const [running, leaving, queued] = [another(1, atWork), another(2, atWork), another(3)];
  const contracts = having({ active: [running, leaving, queued] });
  const slotOf = ({ unit }: WorkSummary, state: "granted" | "ending") => ({
    owner: { type: "work" as const, unit },
    provider: "main",
    state,
    since: "2026-12-26T09:51:00.000Z",
    waiting: [],
  });
  const slots = [slotOf(running, "granted"), slotOf(leaving, "ending"), slotOf(queued, "granted")];
  contracts.slotOccupation.kept = { total: { limit: 3, taken: 3 }, slots };
  const { blocks } = (await contracts.views().status()).view;
  expect(blocks[2]).toEqual(
    taken(
      ["acme/app#2 w1", "main", "em encerramento", at("06:51"), "—"],
      ["acme/app#3 w1", "main", "em uso", at("06:51"), "—"],
    ),
  );
});

test.for([1, 100])("%i Works take three lists, and none is read whole", async (length) => {
  const active = Array.from({ length }, (_, index) => another(index));
  const { views, workSituation } = having({ active });
  const read = vi.spyOn(workSituation, "read");
  const list = vi.spyOn(workSituation, "list");
  await views().status();
  expect(read).not.toHaveBeenCalled();
  expect(list).toHaveBeenCalledTimes(3);
});

test("while the Controller stops, an interrupted one has no line that it refuses", async () => {
  const [, interrupted] = sampleWorks["needs-person"];
  const { installationView, views } = having({ "needs-person": [interrupted!] });
  const since = "2026-12-26T12:00:00.000Z";
  installationView.controller = { state: "stopping", since, waiting: [] };
  const { view } = await views().status();
  const row = ["acme/app#42 w1", "interrompido", at("02:30")];
  expect(view.blocks).toContainEqual(waits([row, "factory ticket 'acme/app#42'"]));
});

describe("nobody says that nothing waits", () => {
  test.for(["active", "ended", "needs-person"] as const)("without the list %s", async (broken) => {
    const { views, workSituation } = installation();
    const list: typeof workSituation.list = async (request) => {
      if (request.state === broken) throw new Error("broken");
      return await workSituation.list(request);
    };
    const { view } = await views({ workSituation: { ...workSituation, list } }).status();
    expect(view.complete).toBe(false);
    expect(view.blocks).toContainEqual(unavailable("Condução"));
    expect(view.blocks).not.toContainEqual(nothingWaits);
  });

  test("what did not answer is told after the ones that wait", async () => {
    const { blocks } = (await gathered().views(failing["engineering-failures.list"]).status()).view;
    expect(blocks.at(-1)).toEqual(unavailable("Engenharia"));
    expect(blocks.at(-2)).toMatchObject({ heading: "Espera uma pessoa" });
  });

  test("with a damaged one, that is told once", async () => {
    const { views, workSituation } = installation();
    const broken = { unit: "W1", unreadable: true } as const;
    Object.assign(workSituation.lists, { active: [broken], "needs-person": [broken] });
    const { view } = await views().status();
    const text =
      "O registro do Trabalho W1 está estragado. Siga «Registro estragado», no guia de instalação.";
    expect(view.complete).toBe(false);
    expect(view.blocks.slice(2)).toEqual([damaged(text)]);
  });
});

test("without Steering, who has a slot goes by its unit", async () => {
  const { slotOccupation, views } = gathered();
  const owner = { type: "work", unit: sampleWorks.active[1]!.unit } as const;
  const slot = { owner, provider: "main", since: "2026-12-26T09:51:00.000Z" } as const;
  slotOccupation.kept = {
    total: { limit: 1, taken: 1 },
    slots: [{ ...slot, state: "granted", waiting: [] }],
  };
  const { view } = await views(failing["work-situation.list"]).status();
  expect(view.blocks.at(-2)).toEqual(taken([owner.unit, "main", "em uso", at("06:51"), "—"]));
});
