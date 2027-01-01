import {
  sampleTicket,
  sampleTicketList,
  ticketMoments,
  type TicketMoment,
} from "@factory/steering/api-test/ticket-situation";
import { describe, expect, test } from "vitest";
import {
  damaged,
  facts,
  failing,
  installation,
  stopped,
  table,
  waiting,
  nothingWaits,
} from "./queries.ts";

const damagedTicket = damaged(
  "O registro do Ticket acme/app#41 está estragado. Siga «Registro estragado», no guia de instalação.",
);
const unreadable = {
  id: sampleTicket().ticket.id,
  reference: "acme/app#41",
  source: "app",
  unreadable: true,
} as const;

const limited = "o GitHub limitou as chamadas até 2026-12-26 07:30 UTC";

describe("the tickets", () => {
  const sources = (...rows: string[][]) => table("Fontes", ["Fonte", "Lida em", "Problema"], rows);
  const columns = ["Ticket", "Aberto", "Recusas"];
  const tickets = (...rows: string[][]) =>
    table("Tickets", columns, rows, {
      empty: "Nenhum Ticket com label ou com Trabalho aberto.",
    });
  const list = sampleTicketList();
  const [refused, , labeled] = list.tickets;

  /** The list of Steering, with what is different in it. */
  function listing(change: Partial<ReturnType<typeof installation>["ticketSituation"]> = {}) {
    const contracts = installation();
    Object.assign(contracts.ticketSituation, {
      sources: list.sources,
      tickets: [
        sampleTicket({ ticket: refused!.ticket, refusals: refused!.refusals, openUnit: null }),
        sampleTicket(),
        { ...sampleTicket({ ticket: labeled!.ticket, openUnit: null }), source: "site" },
      ],
      ...change,
    });
    return contracts;
  }
  const rows = [
    ["acme/app#40", "—", refused!.refusals.map((one) => `${one.text} ${one.howToRetry}`).join()],
    ["acme/app#41", "w2", "—"],
    ["acme/site#7", "—", "—"],
  ];

  test("with their sources, and when each one was read", async () => {
    const { views } = listing();
    expect(await views().tickets({ source: null })).toEqual({
      kind: "read",
      view: {
        complete: true,
        blocks: [
          sources(
            ["app", "2026-12-26 04:03 -03:00", "—"],
            ["site", "2026-12-26 03:30 -03:00", limited],
          ),
          tickets(...rows),
        ],
      },
    });
  });

  test("a source that was never read, and one that only reads the tickets it knows", async () => {
    const [app, site] = list.sources;
    const { views } = listing({
      sources: [
        { ...app!, readAt: null, discoverySuspended: true },
        { ...site!, discoverySuspended: true },
      ],
    });
    const { view } = await views().tickets({ source: null });
    const suspended = "a busca de Tickets novos espera a cota";
    expect(view.blocks[0]).toEqual(
      sources(
        ["app", "ainda não", suspended],
        ["site", "2026-12-26 03:30 -03:00", `${limited}; ${suspended}`],
      ),
    );
  });

  test("only the ones of a source; of one without any, and of one that does not exist, it says so", async () => {
    const { views } = listing();
    const { view } = await views().tickets({ source: "site" });
    expect(view.blocks).toEqual([
      sources(["site", "2026-12-26 03:30 -03:00", limited]),
      tickets(rows[2]!),
    ]);
    const { view: idle } = await listing({ tickets: [] }).views().tickets({ source: "site" });
    expect(idle.blocks[1]).toEqual(tickets());
    const { view: none } = await views().tickets({ source: "shop" });
    const empty = "A Instalação não lê nenhuma fonte com o nome `shop`.";
    expect(none).toEqual({ complete: true, blocks: [table("Tickets", columns, [], { empty })] });
  });

  test("a damaged one, in the middle, does not hide the others", async () => {
    const { views, ticketSituation } = listing();
    ticketSituation.tickets = ticketSituation.tickets.with(1, unreadable);
    const { view } = await views().tickets({ source: null });
    expect(view.complete).toBe(false);
    expect(view.blocks.slice(1)).toEqual([
      { ...tickets(rows[0]!, rows[2]!), empty: null },
      damagedTicket,
    ]);
  });

  test("only a damaged one: it never says that there is none", async () => {
    const { views } = listing({ sources: [], tickets: [unreadable] });
    const { view } = await views().tickets({ source: null });
    expect(view).toEqual({ complete: false, blocks: [damagedTicket] });
  });

  test("without a Controller", async () => {
    const { installationView, views } = listing({ sources: [], tickets: [] });
    installationView.controller = { state: "stopped", end: null, at: null };
    const { view } = await views().tickets({ source: null });
    expect(view).toEqual({ complete: true, blocks: [stopped, tickets()] });
  });
});

describe("a ticket", () => {
  const { ticket, notices, commands } = sampleTicket();
  const ask = { ticket: ticket.reference };
  const start = (Leitura: string, rest: Record<string, string> = {}) =>
    facts(null, {
      Título: ticket.title,
      Endereço: { text: ticket.url, link: ticket.url },
      Fonte: "app",
      Leitura,
      ...rest,
    });
  const authorized = "autorizado, lido em 2026-12-26 04:03 -03:00";
  const notice = (...next: string[]) =>
    table(
      "Avisos",
      ["Aviso", "Título", "O que houve", "Quem resolve", "Desde"],
      [
        [
          "a1",
          notices[0]!.title,
          notices[0]!.what,
          "quem cuida do Ticket",
          "2026-12-26 03:10 -03:00",
        ],
      ],
      { main: "Título", next: [next] },
    );
  const [asked] = ticketMoments["an agent asked for a person"].notices;
  const whatToDo = { kind: "text", heading: "Aviso a1", text: notices[0]!.lines.join("\n") };
  const works = (...rows: string[][]) =>
    table(
      "Trabalhos",
      ["Trabalho", "Desfecho", "Fim"],
      [["w1", "cancelado", "2026-12-25 12:00 -03:00"], ...rows],
    );
  const given = (...rows: string[][]) =>
    table(
      "Comandos",
      ["Quem", "Quando", "Texto", "Situação", "Resultado"],
      [
        ["ana", "2026-12-26 02:00 -03:00", commands[0]!.text, "aceito", commands[0]!.result!],
        ["bia", "2026-12-26 02:10 -03:00", commands[1]!.text, "recusado", commands[1]!.result!],
        ...rows,
      ],
    );
  const pending = (...row: string[]) =>
    table("Pendências no Ticket", ["O quê", "Situação", "Próxima tentativa", "Motivo"], [row]);
  const open = ["w2", "em aberto", "—"];
  const whole = [start(authorized), notice(...notices[0]!.acts), whatToDo, works(open), given()];

  /** One for each way of the screen. The words of the states are in tables that do not compile without one of them. */
  const shown: Partial<Record<TicketMoment, readonly unknown[]>> = {
    "the one of the sample": whole,
    "the last reading failed": [
      start(
        "sem leitura desde 2026-12-26 03:30 -03:00: a última leitura do GitHub falhou; nova tentativa em 2026-12-26 07:15 UTC",
      ),
      ...whole.slice(1),
    ],
    "the label was taken away": [
      start(
        "autorização retirada, lido em 2026-12-26 04:03 -03:00: a label `ready-for-agent` foi retirada",
      ),
      notice(),
      ...whole.slice(2),
    ],
    "it was refused": [
      start(authorized),
      works(),
      table(
        "Recusas",
        ["O que houve", "Como tentar de novo", "Desde"],
        ticketMoments["it was refused"].refusals.map((one) => [
          one.text,
          one.howToRetry,
          "2026-12-26 01:01 -03:00",
        ]),
      ),
      given(),
    ],
    "the label of before is still there": [
      start(authorized, {
        "Espera para entrar": "a Factory ainda está retirando a label do ciclo anterior",
      }),
      works(),
      given(),
    ],
    "commands that are not over": [
      start(authorized),
      notice(),
      whatToDo,
      works(open),
      given(
        ["ana", "2026-12-26 04:00 -03:00", "cancel", "em andamento", "—"],
        ["bia", "2026-12-26 04:01 -03:00", "limit cost 60", "recebido", "—"],
      ),
    ],
    "an agent asked for a person": [
      start(authorized),
      table(
        "Avisos",
        ["Aviso", "Título", "O que houve", "Quem resolve", "Desde"],
        [["—", asked.title, asked.what, "quem cuida do Ticket", "2026-12-26 03:10 -03:00"]],
        { main: "Título" },
      ),
      { kind: "text", heading: asked.title, text: asked.lines.join("\n") },
      {
        kind: "text",
        heading: `${asked.title}: O que o agente escreveu em «Resumo»`,
        text: asked.quoted[0].text,
      },
      works(open),
      given(),
    ],
    "an effect that is due": [
      ...whole,
      pending("Reivindicação", "a enviar", "2026-12-26 01:00 -03:00", "—"),
    ],
    "an effect that GitHub refused": [
      ...whole,
      pending("Aviso", "falhou", "—", "o GitHub recusou: Resource not accessible by integration"),
    ],
  };
  test.for(Object.entries(shown))("%s", async ([moment, blocks]) => {
    const { ticketSituation, views } = installation();
    ticketSituation.tickets = [sampleTicket(ticketMoments[moment as TicketMoment])];
    expect(await views().ticket(ask)).toEqual({ kind: "read", view: { complete: true, blocks } });
  });

  test("what nobody read yet, and a notice that no command mentions and has nothing to do", async () => {
    const { ticketSituation, views } = installation();
    const mute = { ...notices[0]!, notice: null, lines: [], acts: [], who: "nobody" } as const;
    const told = { ...notices[0]!, notice: null };
    ticketSituation.tickets = [sampleTicket({ observedAt: null, notices: [mute, told] })];
    const answer = await views().ticket(ask);
    const blocks = answer.kind === "read" ? answer.view.blocks : [];
    const columns = ["Aviso", "Título", "O que houve", "Quem resolve", "Desde"];
    const { title, what, acts } = told;
    const at = "2026-12-26 03:10 -03:00";
    expect(blocks.slice(0, 4)).toEqual([
      start("ainda não lido"),
      table(
        "Avisos",
        columns,
        [
          ["—", title, what, "ninguém, resolve-se sozinho", at],
          ["—", title, what, "quem cuida do Ticket", at],
        ],
        { main: "Título", next: [null, acts] },
      ),
      { ...whatToDo, heading: title },
      works(open),
    ]);
  });

  test("nothing but the start, without a Controller", async () => {
    const { installationView, ticketSituation, views } = installation();
    installationView.controller = { state: "stopped", end: null, at: null };
    const nothing = { notices: [], cycles: [], openUnit: null, commands: [] };
    ticketSituation.tickets = [sampleTicket(nothing)];
    const view = { complete: true, blocks: [stopped, start(authorized)] };
    expect(await views().ticket(ask)).toEqual({ kind: "read", view });
  });

  test("its record is damaged", async () => {
    const { ticketSituation, views } = installation();
    ticketSituation.tickets = [unreadable];
    const view = { complete: false, blocks: [damagedTicket] };
    expect(await views().ticket(ask)).toEqual({ kind: "read", view });
  });

  test("the Installation does not know it", async () => {
    const text = "Esta Instalação não conhece o Ticket acme/app#99.";
    const answer = await installation().views().ticket({ ticket: "acme/app#99" });
    expect(answer).toEqual({ kind: "unknown", text });
  });
});

describe("in the status", () => {
  const ticketOf = (number: number) => ({
    ...sampleTicket().ticket,
    reference: `acme/app#${number}`,
  });
  const fact = { code: "one", howToRetry: "Abra outro Ticket." };
  const older = { ...fact, text: "Veio antes.", since: "2026-12-26T06:00:00.000Z" };
  const newer = { ...fact, text: "Veio depois.", since: "2026-12-26T07:00:00.000Z" };

  test("the tickets that did not enter wait for a person, the oldest first, after the rest", async () => {
    const { ticketSituation, resourceFailures, views } = installation();
    ticketSituation.tickets = [
      sampleTicket({ ticket: ticketOf(41), refusals: [newer], openUnit: null }),
      sampleTicket({ ticket: ticketOf(42), refusals: [older, newer], openUnit: null }),
    ];
    const refused = (heading: string | null) =>
      table(
        heading,
        ["Ticket recusado", "Desde", "Motivo"],
        [
          ["acme/app#42", "2026-12-26 03:00 -03:00", "Veio antes. Abra outro Ticket."],
          ["acme/app#41", "2026-12-26 04:00 -03:00", "Veio depois. Abra outro Ticket."],
          ["acme/app#42", "2026-12-26 04:00 -03:00", "Veio depois. Abra outro Ticket."],
        ],
      );
    const shown = async () => (await views().status()).view.blocks.slice(2);
    expect(await shown()).toEqual([refused("Espera uma pessoa")]);
    resourceFailures.kept = { failures: [], unreadable: [{ what: "a Imagem", id: "I1" }] };
    expect(await shown()).toEqual([
      table("Espera uma pessoa", waiting, [["Problemas", "1 problema na Instalação", "—"]], {
        main: "Situação",
        next: ["factory problem"],
      }),
      refused(null),
    ]);
  });

  test("a damaged one may wait for a person", async () => {
    const { ticketSituation, views } = installation();
    ticketSituation.tickets = [unreadable];
    const { view } = await views().status();
    expect(view.complete).toBe(false);
    expect(view.blocks).toContainEqual(damagedTicket);
    expect(JSON.stringify(view.blocks)).not.toContain("Nada espera uma pessoa.");
  });

  const [app, site] = sampleTicketList().sources;
  test.for([
    {
      name: "the oldest of them",
      sources: [app!, { ...site!, problem: null }],
    },
    {
      name: "the only one, and why it is old",
      sources: [site!],
      warning: `Fontes: ${limited}.`,
    },
    {
      name: "the oldest of them, and which one is not read",
      sources: [app!, site!],
      warning: `Fontes: site: ${limited}.`,
    },
    {
      name: "the first of two that are not read",
      sources: [app!, site!, { ...site!, source: "docs" }],
      warning: `Fontes: site: ${limited} (e mais 1 fonte com problema).`,
    },
    {
      name: "one that nobody read, before two others with a problem",
      sources: [
        { ...app!, discoverySuspended: true },
        { ...site!, source: "docs", readAt: null },
        site!,
      ],
      said: "ainda não",
      warning: `Fontes: docs: ${limited} (e mais 2 fontes com problema).`,
    },
  ])(
    "when the sources were read: $name",
    async ({ sources, said = "2026-12-26 03:30 -03:00", warning }) => {
      const { ticketSituation, views } = installation();
      ticketSituation.sources = sources;
      const begin = { Release: "0.1.0", Controlador: "rodando desde 2026-12-25 22:12 -03:00" };
      const seen = { Vagas: "0 de 1", "Fontes lidas em": said };
      const { complete, blocks } = (await views().status()).view;
      expect(complete).toBe(true);
      expect(blocks[0]).toEqual(facts(null, { ...begin, ...seen }));
      // After the list, where a long one does not hide it.
      const told = warning ? [{ kind: "note", tone: "warn", text: warning }] : [];
      expect(blocks.slice(2)).toEqual([nothingWaits, ...told]);
      const { view } = await views(failing["installation-view.view"]).status();
      expect(view.blocks[0]).toEqual(facts(null, seen));
    },
  );
});
