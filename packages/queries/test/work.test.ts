import { sampleChange } from "@factory/engineering/api-test/change-situation";
import { sampleReadiness } from "@factory/engineering/api-test/readiness-situation";
import type { KnownRun } from "@factory/execution/api/run-situation";
import { sampleSituation } from "@factory/execution/api-test/run-situation";
import { situations } from "@factory/resources/api-test/owner-resources";
import { sampleTicket } from "@factory/steering/api-test/ticket-situation";
import { sampleUnit, sampleWork, workMoments } from "@factory/steering/api-test/work-situation";
import { describe, expect, test } from "vitest";
import type { Block, Cell } from "../src/api/types.ts";
import { damaged, facts, failing, installation, note, table, unavailable } from "./queries.ts";

const at = (time: string) => `2026-12-26T${time}:00.000Z`;
const commitOf = (digit: string) => digit.repeat(40);
const text = (heading: string, lines: readonly string[]): Block => ({
  kind: "text",
  heading,
  text: lines.join("\n"),
});
/** Without a heading: only so they may be copied as they are. */
const toCopy = (lines: readonly string[]) => ({ ...text("", lines), heading: null });
const check = "factory ticket 'acme/app#41' check";
const resource = "5c1e0000-0000-4000-8000-00000000000a";
const pullRequest = {
  text: "#7, aberto, lido em 2026-12-26 07:35 -03:00",
  link: "https://github.com/acme/shop/pull/7",
};
const exporting = (named = "'acme/app#41' w2") => ({
  Código: [`factory work ${named} export <pasta>`],
});

const noCode = { versions: [], points: [], pullRequest: null };

/** Its agent stopped at the limit, and the pull request of its first version is open. */
function stoppedWork() {
  const all = installation();
  all.ticketSituation.tickets = [sampleTicket()];
  const [cause] = sampleSituation.stops[0]!.causes;
  const fact = { code: "time-exhausted", text: "O tempo da atividade acabou." };
  const run: KnownRun = {
    ...sampleSituation,
    occurrences: [
      { position: "0", step: "implement", state: "stopped", since: at("06:10"), delay: null },
    ],
    stops: [
      {
        stop: "s1",
        openedAt: at("06:10"),
        position: "0",
        step: "implement",
        causes: [{ ...cause!, code: "time-exhausted", fact }],
      },
    ],
  };
  all.runSituation.kept.set(sampleWork().currentRun!, run);
  all.ownerResources.kept.set(sampleUnit, [{ resource, provider: "main", ...situations.active }]);
  const shown = async (broken?: Parameters<typeof all.views>[0]) => {
    const answer = await all.views(broken).work({ unit: sampleUnit });
    if (answer.kind !== "read") throw new Error(answer.text);
    return answer.view;
  };
  return { ...all, run, shown };
}

/** What comes first, with something else in it. null: it is not there. */
const startWith = (
  change: Record<string, string | Cell | null>,
  next: Parameters<typeof facts>[2] = exporting(),
) => {
  const items: Record<string, string | Cell | null> = {
    Ticket: "acme/app#41 Somar dois números",
    "Ticket lido em": "2026-12-26 04:03 -03:00",
    Trabalho: "w2",
    Estado: "parado, espera uma pessoa",
    Desde: "2026-12-26 03:10 -03:00",
    Desfecho: null,
    PR: pullRequest,
    Código: "guardado nesta Instalação",
    ...change,
  };
  const left = Object.entries(items).flatMap(([label, value]) =>
    value === null ? [] : [[label, value] as const],
  );
  return facts(null, Object.fromEntries(left), next);
};

const [notice] = sampleTicket().notices;
const blocks = {
  start: startWith({}),
  notices: table(
    "Avisos",
    ["Aviso", "Título", "O que houve", "Quem resolve", "Desde"],
    [["a1", notice!.title, notice!.what, "quem cuida do Ticket", "2026-12-26 03:10 -03:00"]],
    { main: "Título" },
  ),
  a1: text("Aviso a1", notice!.lines),
  given: note("O que você pode mandar:"),
  acts: toCopy(sampleWork().acts),
  spent: table(
    "Gasto",
    ["", "Gasto", "Limite", "Saldo"],
    [
      ["Tempo", "120 min", "480 min", "360 min"],
      ["Dinheiro", "US$ 9,80 + 1 mensagem sem custo informado", "US$ 40,00", "US$ 30,20"],
    ],
  ),
  run: table(
    "Execução em curso",
    ["Atividade", "Situação", "Desde", "Motivo"],
    [["implement", "parada", "2026-12-26 03:10 -03:00", "O tempo da atividade acabou."]],
    { empty: "Ainda não começou." },
  ),
  toHistory: note("O que os agentes fizeram:"),
  history: toCopy(["factory work 'acme/app#41' w2 --history"]),
  comment: facts("Comentário do PR", { Situação: "em dia" }),
  change: table(
    "Mudança",
    ["Versão", "Commit", "Quando"],
    [["1, publicada", commitOf("3"), "2026-12-26 07:30 -03:00"]],
  ),
  sandboxes: table(
    "Sandboxes",
    ["Recurso", "Provedor", "Situação", "Proteções abertas", "O que falta"],
    [
      [
        resource,
        "main",
        "ativo",
        "uso, preservação",
        "Execução ainda usa a Sandbox. O progresso ainda não está guardado.",
      ],
    ],
  ),
};
/** In the place of some of them. null: it is not there. */
const but = (change: Partial<Record<keyof typeof blocks, Block | null>>) =>
  Object.values({ ...blocks, ...change }).filter((block) => block !== null);

test("one that waits for a person: why, and what to do", async () => {
  expect(await stoppedWork().shown()).toEqual({ complete: true, blocks: but({}) });
});

test("a title cannot enter a line to copy", async () => {
  const { shown, workSituation } = stoppedWork();
  const title = "'; rm -rf ~ #\u001b[2J";
  workSituation.kept.set(sampleUnit, sampleWork({ ticket: { ...sampleWork().ticket, title } }));
  const start = startWith({ Ticket: `acme/app#41 ${title}` });
  expect(await shown()).toEqual({ complete: true, blocks: but({ start }) });
});

test("with something in every block", async () => {
  const { changeSituation, readinessSituation, shown, workSituation } = stoppedWork();
  const lost = (digit: string, subject: string) => ({ commit: commitOf(digit), subject });
  const gone = { code: "sandbox-vanished", text: "o ambiente sumiu" };
  changeSituation.kept.set(
    sampleUnit,
    sampleChange({
      versions: ["3", "4"].map((digit, index) => ({
        number: index + 1,
        tip: commitOf(digit),
        promotedAt: at("05:00"),
      })),
      episodes: [
        {
          episode: "e1",
          openedAt: at("06:00"),
          cause: { code: "silent", text: "o ambiente não responde" },
          lastTriedAt: at("06:02"),
        },
      ],
      losses: [
        {
          at: at("05:50"),
          cause: gone,
          lost: [lost("5", "Somar"), lost("6", "Testar")],
          dataMissing: true,
        },
        {
          at: at("05:40"),
          cause: { code: "stash-lost", text: "um stash se perdeu" },
          lost: [],
          dataMissing: false,
        },
      ],
      effects: [
        { effect: "x1", type: "comment", since: at("05:30"), nextAt: null, lastCheckedAt: null },
        {
          effect: "x2",
          type: "branch",
          since: at("05:31"),
          nextAt: at("06:20"),
          lastCheckedAt: null,
        },
      ],
      readAt: null,
    }),
  );
  const deleted = { code: "comment-removed", text: "o comentário foi apagado" };
  const comment = { state: "blocked", cause: deleted } as const;
  readinessSituation.kept.set(sampleUnit, sampleReadiness({ state: "integrated", comment }));
  const moments = ["its pull request went to another branch", "GitHub does not answer"] as const;
  const [stray, unread] = moments.map((moment) => sampleWork(workMoments[moment]));
  const [failed] = sampleWork(workMoments["a step on the way to its run failed"]).steps;
  const [halted] = sampleWork(workMoments["a step on the way to its run stopped"]).steps;
  workSituation.kept.set(
    sampleUnit,
    sampleWork({
      strayIntegration: stray!.strayIntegration,
      restrictions: unread!.restrictions,
      queue: { position: null, waitsFor: { code: "slot", text: "não há Vaga livre" } },
      steps: [failed!, halted!],
      discards: [
        { by: "ana", at: at("05:10"), lost: ["`7777777` Rascunho", "`8888888` Outro"] },
        { by: "bia", at: at("05:20"), lost: [] },
      ],
    }),
  );

  expect(await shown()).toEqual({
    complete: true,
    blocks: [
      startWith({
        PR: { ...pullRequest, text: "#7, integrado, ainda não lido" },
        Código: "guardado nesta Instalação, com commits não publicados",
      }),
      {
        kind: "note",
        tone: "warn",
        text: "O PR #7 foi integrado em `release`, fora do destino. Não conta como entrega.",
      },
      blocks.notices,
      blocks.a1,
      blocks.given,
      blocks.acts,
      blocks.spent,
      facts("Fila", { Lugar: "não disputa agora", Espera: "não há Vaga livre" }),
      table(
        "Restrições",
        ["O quê", "Desde"],
        [["a Factory não consegue ler o Ticket", "2026-12-26 03:30 -03:00"]],
      ),
      blocks.run,
      blocks.toHistory,
      blocks.history,
      facts("Comentário do PR", { Situação: "impedido", Motivo: "o comentário foi apagado" }),
      table(
        "Mudança",
        ["Versão", "Commit", "Quando"],
        [
          ["1, publicada", commitOf("3"), "2026-12-26 02:00 -03:00"],
          ["2", commitOf("4"), "2026-12-26 02:00 -03:00"],
        ],
      ),
      table(
        "Progresso em risco",
        ["Episódio", "Motivo", "Desde"],
        [["e1", "o ambiente não responde", "2026-12-26 03:00 -03:00"]],
      ),
      table(
        "Perdas",
        ["Quando", "Motivo", "Commit"],
        [
          ["2026-12-26 02:40 -03:00", "um stash se perdeu", "—"],
          ["2026-12-26 02:50 -03:00", "o ambiente sumiu", "5555555 Somar"],
          ["2026-12-26 02:50 -03:00", "o ambiente sumiu", "6666666 Testar"],
          ["2026-12-26 02:50 -03:00", "o ambiente sumiu", "não se sabe tudo o que se perdeu"],
        ],
      ),
      table(
        "Efeitos pendentes no GitHub",
        ["O quê", "Desde", "Próxima tentativa"],
        [
          ["comentário do PR", "2026-12-26 02:30 -03:00", "só com `check`"],
          ["envio da branch", "2026-12-26 02:31 -03:00", "2026-12-26 03:20 -03:00"],
        ],
        { next: [check] },
      ),
      blocks.sandboxes,
      table(
        "Passos que falharam",
        ["Passo", "Falhas", "Próxima tentativa", "Motivo"],
        [
          ["registrar o Trabalho", "2", "2026-12-26 04:15 -03:00", failed!.fact.text],
          ["pedir a Vaga", "1", "só com `check`", halted!.fact.text],
        ],
        { next: [null, check] },
      ),
      table(
        "Descartes",
        ["Quando", "Quem", "Commit"],
        [
          ["2026-12-26 02:10 -03:00", "ana", "`7777777` Rascunho"],
          ["2026-12-26 02:10 -03:00", "ana", "`8888888` Outro"],
          ["2026-12-26 02:20 -03:00", "bia", "—"],
        ],
      ),
    ],
  });
});

test.for([
  {
    name: "what was saved after the version that is there",
    only: { points: ["3", "4"].map(commitOf) },
  },
  { name: "a version that was not published yet", only: { publishedVersion: null } },
])("what GitHub does not have is only here: $name", async ({ only }) => {
  const { changeSituation, shown } = stoppedWork();
  changeSituation.kept.set(sampleUnit, sampleChange(only));
  const start = startWith({ Código: "guardado nesta Instalação, com commits não publicados" });
  expect((await shown()).blocks[0]).toEqual(start);
});

test("a notice that no command mentions goes by its title, and one may have nothing more to say", async () => {
  const { shown, ticketSituation } = stoppedWork();
  const unnamed = { ...notice!, notice: null, title: "O PR foi fechado" };
  ticketSituation.tickets = [sampleTicket({ notices: [unnamed, { ...notice!, lines: [] }] })];
  const since = "2026-12-26 03:10 -03:00";
  const columns = ["Aviso", "Título", "O que houve", "Quem resolve", "Desde"];
  const rows = [
    ["—", "O PR foi fechado", notice!.what, "quem cuida do Ticket", since],
    ["a1", notice!.title, notice!.what, "quem cuida do Ticket", since],
  ];
  const [notices, a1] = [
    table("Avisos", columns, rows, { main: "Título" }),
    text("O PR foi fechado", notice!.lines),
  ];
  expect(await shown()).toEqual({ complete: true, blocks: but({ notices, a1 }) });
});

test("one that was just born: nothing is shown as zero", async () => {
  const all = stoppedWork();
  all.changeSituation.kept.clear();
  all.readinessSituation.kept.clear();
  all.ownerResources.kept.clear();
  all.ticketSituation.tickets = [sampleTicket({ observedAt: null, notices: [] })];
  const born = sampleWork({
    ...workMoments["nobody asked for its slot yet"],
    spent: { seconds: 0, costMicroUsd: 0, unknownMessages: 0 },
    balance: { minutes: 480, costMicroUsd: 40_000_000 },
  });
  all.workSituation.kept.set(sampleUnit, born);
  const start = startWith(
    { "Ticket lido em": "ainda não", Estado: "na fila", PR: "ainda não", Código: "ainda não" },
    {},
  );
  expect(await all.shown()).toEqual({
    complete: true,
    blocks: [
      start,
      blocks.given,
      toCopy(born.acts),
      table(
        "Gasto",
        ["", "Gasto", "Limite", "Saldo"],
        [
          ["Tempo", "nenhum", "480 min", "480 min"],
          ["Dinheiro", "nenhum", "US$ 40,00", "US$ 40,00"],
        ],
      ),
      facts("Fila", { Lugar: "1", Espera: "a Vaga, que a Factory ainda não pediu" }),
    ],
  });
});

describe("one that ended", () => {
  const over = (moment: "it was canceled" | "it was delivered") => {
    const all = stoppedWork();
    all.workSituation.kept.set(sampleUnit, sampleWork(workMoments[moment]));
    all.ownerResources.kept.clear();
    // The notices are of the next Work.
    all.ticketSituation.tickets = [sampleTicket({ openUnit: "another" })];
    return all;
  };
  const canceled = {
    Estado: "cancelado: a Factory não cuida mais deste Trabalho",
    Desde: "2026-12-26 04:00 -03:00",
    Desfecho: "cancelado: a label `ready-for-agent` foi retirada",
  };
  const gone = { notices: null, a1: null, given: null, acts: null, run: null, sandboxes: null };

  test.for([
    { moment: "it was canceled", ...canceled },
    {
      moment: "it was delivered",
      Estado: "entregue",
      Desde: "2026-12-26 04:03 -03:00",
      Desfecho: "entregue: o PR #7 foi integrado em `main`",
    },
  ] as const)("$moment", async ({ moment, ...items }) => {
    const shown = await over(moment).shown();
    expect(shown).toEqual({ complete: true, blocks: but({ ...gone, start: startWith(items) }) });
  });

  test("before any code: there is none, and there will not be", async () => {
    const { changeSituation, readinessSituation, shown } = over("it was canceled");
    const integration = { kind: "no-pull-request" } as const;
    const comment = { state: "none", cause: null } as const;
    readinessSituation.kept.set(sampleUnit, { state: "none", integration, comment });
    changeSituation.kept.set(sampleUnit, sampleChange(noCode));
    const { Estado, Desde, Desfecho } = canceled;
    const start = startWith({ Estado, Desde, Desfecho, PR: "nenhum", Código: "nenhum" }, {});
    expect((await shown()).blocks[0]).toEqual(start);
  });

  test.for([
    { name: "no notice is left to say how to save it, or to give it up", closedAt: null },
    { name: "closed records take no line", closedAt: at("09:00") },
  ])("with progress that could not be saved: $name", async ({ closedAt }) => {
    const { changeSituation, installationView, shown } = over("it was canceled");
    installationView.closedAt = closedAt;
    const cause = { code: "silent", text: "o ambiente não responde" };
    const episode = { episode: "e1", openedAt: at("06:00"), cause, lastTriedAt: at("06:02") };
    changeSituation.kept.set(
      sampleUnit,
      sampleChange({ versions: [], publishedVersion: null, episodes: [episode] }),
    );
    const { blocks: all } = await shown();
    // What was saved before it may be taken, also from closed records.
    expect(JSON.stringify(all)).toContain("factory work 'acme/app#41' w2 export <pasta>");
    const lines = closedAt ? [] : [check, "factory ticket 'acme/app#41' w2 discard"];
    expect(all.at(-1)).toEqual(
      table(
        "Progresso em risco",
        ["Episódio", "Motivo", "Desde"],
        [["e1", cause.text, "2026-12-26 03:00 -03:00"]],
        { next: [lines] },
      ),
    );
  });
});

describe("its run", () => {
  const columns = ["Atividade", "Situação", "Desde", "Motivo"];
  const empty = "Ainda não começou.";
  const text = "a última leitura do GitHub falhou; nova tentativa em 2026-12-26 07:45 UTC";
  const unread = { state: "inconclusive", fact: { code: "batch-failed", text } } as const;
  const wait = `Espera o GitHub: ${text}.`;

  test("asked for, and it did not begin", async () => {
    const { runSituation, shown } = stoppedWork();
    runSituation.kept.clear();
    const run = table("Execução em curso", columns, [], { empty });
    expect(await shown()).toEqual({ complete: true, blocks: but({ run }) });
  });

  test("its agent just began, and spent nothing yet: what it does can be seen", async () => {
    const { shown, workSituation } = stoppedWork();
    const spent = { seconds: 0, costMicroUsd: 0, unknownMessages: 0 };
    workSituation.kept.set(sampleUnit, sampleWork({ spent }));
    expect((await shown()).blocks).toContainEqual(blocks.history);
  });

  test.for([
    { name: "GitHub answers", native: "under-way", reading: {}, why: "—" },
    {
      name: "GitHub does not answer",
      native: "under-way",
      reading: { reading: unread },
      why: wait,
    },
    { name: "an agent works", native: null, reading: { reading: unread }, why: "—" },
    {
      name: "another Work of the ticket publishes",
      native: "under-way",
      reading: { reading: unread, openUnit: "w3" },
      why: "—",
    },
  ])("its last activity goes on, and $name", async ({ native, reading, why }) => {
    const { run, runSituation, shown, ticketSituation } = stoppedWork();
    const [activity] = run.occurrences;
    runSituation.kept.set(sampleWork().currentRun!, {
      ...run,
      occurrences: [
        { ...activity!, state: "done" },
        { ...activity!, position: "1", step: "publish", state: "in-progress" },
      ],
      stops: [],
      native: native ? [{ operation: "publish", answer: native }] : [],
    });
    ticketSituation.tickets = [{ ...sampleTicket(), ...reading }];
    const since = "2026-12-26 03:10 -03:00";
    const rows = [
      ["implement", "aceita", since, "—"],
      ["publish", "em curso", since, why],
    ];
    expect((await shown()).blocks).toContainEqual(
      table("Execução em curso", columns, rows, { empty }),
    );
  });

  test("the whole of it stopped; one activity waits also for the quota, and another is over, like the sandbox", async () => {
    const { ownerResources, run, runSituation, shown } = stoppedWork();
    ownerResources.kept.set(sampleUnit, [{ resource, provider: "main", ...situations.ended }]);
    const reason = { code: "model-quota", text: "A cota do modelo acabou." };
    const delay = { reason, since: at("06:05"), until: at("12:00") };
    const [activity] = run.occurrences;
    const fact = { code: "unreadable", text: "a cópia da Definição está estragada" };
    const [stop] = run.stops;
    runSituation.kept.set(sampleWork().currentRun!, {
      ...run,
      occurrences: [
        { ...activity!, delay },
        { ...activity!, position: "1", step: "review", state: "done" },
      ],
      stops: [
        stop!,
        { ...stop!, position: null, step: null, causes: [{ ...stop!.causes[0]!, fact }] },
      ],
    });
    const since = "2026-12-26 03:10 -03:00";
    const both = "O tempo da atividade acabou. A cota do modelo acabou.";
    const rows = [
      ["implement", "parada", since, both],
      ["review", "aceita", since, "—"],
      ["a execução inteira", "parada", since, fact.text],
    ];
    const shownRun = table("Execução em curso", columns, rows, { empty });
    const sandboxes = table(
      "Sandboxes",
      ["Recurso", "Provedor", "Situação", "Proteções abertas", "O que falta"],
      [[resource, "main", "encerrado, e a máquina parada pode ter ficado no provedor", "—", "—"]],
    );
    expect(await shown()).toEqual({ complete: true, blocks: but({ run: shownRun, sandboxes }) });
  });
});

describe("a part that does not answer, or that cannot be read, does not hide the others", () => {
  const warning = (what: string) =>
    damaged(`${what} está estragado. Siga «Registro estragado», no guia de instalação.`);
  /** Without what only Steering knows. */
  const byUnit = facts(
    null,
    { Trabalho: sampleUnit, PR: pullRequest, Código: "guardado nesta Instalação" },
    exporting(sampleUnit),
  );
  const ofOthers = [byUnit, blocks.comment, blocks.change, blocks.sandboxes];
  const withoutEngineering = { PR: null, Código: null };

  test.for([
    { reading: "work-situation.read", expected: [unavailable("Condução"), ...ofOthers] },
    {
      reading: "ticket-situation.read",
      expected: but({
        start: startWith({ "Ticket lido em": null }),
        notices: unavailable("Condução"),
        a1: null,
      }),
    },
    {
      reading: "run-situation.read",
      expected: but({ run: unavailable("Execução"), toHistory: null, history: null }),
    },
    {
      reading: "owner-resources.read",
      expected: but({ sandboxes: unavailable("Recursos") }),
    },
    {
      reading: "change-situation.read",
      expected: [
        startWith(withoutEngineering, {}),
        unavailable("Engenharia"),
        ...but({ start: null, change: null }),
      ],
    },
    {
      reading: "readiness-situation.read",
      expected: [
        startWith({ PR: { ...pullRequest, text: "#7, lido em 2026-12-26 07:35 -03:00" } }),
        unavailable("Engenharia"),
        ...but({ start: null, comment: null }),
      ],
    },
  ] as const)("without $reading", async ({ reading, expected }) => {
    const { shown } = stoppedWork();
    expect(await shown(failing[reading])).toEqual({ complete: false, blocks: expected });
  });

  test("its record in Steering", async () => {
    const { changeSituation, shown, workSituation } = stoppedWork();
    workSituation.kept.set(sampleUnit, "unreadable");
    const start = warning("O registro deste Trabalho, em Condução,");
    expect(await shown()).toEqual({ complete: false, blocks: [start, ...ofOthers] });
    changeSituation.kept.set(sampleUnit, sampleChange(noCode));
    // It may be over: "ainda não" would say that it is not.
    const none = facts(null, { Trabalho: sampleUnit, PR: "nenhum", Código: "nenhum" });
    expect((await shown()).blocks[1]).toEqual(none);
  });

  test("its record in Engineering", async () => {
    const { changeSituation, readinessSituation, shown } = stoppedWork();
    changeSituation.kept.set(sampleUnit, "unreadable");
    readinessSituation.kept.set(sampleUnit, "unreadable");
    const change = warning("O registro deste Trabalho, em Engenharia,");
    expect(await shown()).toEqual({
      complete: false,
      blocks: [
        startWith(withoutEngineering, {}),
        change,
        ...but({ start: null, comment: null, change: null }),
      ],
    });
  });

  test("the ones of its run and of its ticket", async () => {
    const { runSituation, shown, ticketSituation } = stoppedWork();
    runSituation.kept.set(sampleWork().currentRun!, "unreadable");
    const { id } = sampleWork().ticket;
    ticketSituation.tickets = [{ id, reference: "acme/app#41", source: "app", unreadable: true }];
    expect(await shown()).toEqual({
      complete: false,
      blocks: but({
        start: startWith({ "Ticket lido em": null }),
        notices: warning("O registro do Ticket deste Trabalho"),
        a1: null,
        run: warning("O registro da execução deste Trabalho"),
      }),
    });
  });

  test("without Steering, one that nobody knows", async () => {
    const { changeSituation, readinessSituation, ownerResources, shown } = stoppedWork();
    for (const { kept } of [changeSituation, readinessSituation, ownerResources]) kept.clear();
    expect(await shown(failing["work-situation.read"])).toEqual({
      complete: false,
      blocks: [
        unavailable("Condução"),
        facts(null, { Trabalho: sampleUnit }),
        note("Engenharia não conhece este Trabalho."),
      ],
    });
  });
});

test("one that does not exist", async () => {
  const answer = await installation().views().work({ unit: "nope" });
  expect(answer).toEqual({ kind: "unknown", text: "Não existe esse Trabalho." });
});
