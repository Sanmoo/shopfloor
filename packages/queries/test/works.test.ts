import { sampleUnit, sampleWorks } from "@factory/steering/api-test/work-situation";
import { expect, test } from "vitest";
import { damaged, gathered, installation, note, stopped, table } from "./queries.ts";

const active = (...rows: string[][]) =>
  table(null, ["Trabalho", "Título", "Estado", "Desde", "Gasto"], rows, {
    main: "Estado",
    empty: "Nenhum Trabalho ativo.",
  });
const ended = (...rows: string[][]) =>
  table(null, ["Trabalho", "Título", "Desfecho", "Fim", "Gasto"], rows, {
    main: "Desfecho",
    empty: "Nenhum Trabalho encerrado.",
  });
const spent = "2 h, US$ 9,80 + 1 mensagem sem custo informado";
const ofActive = [
  ["44 w1", "Trocar o logotipo", "na fila: não há Vaga livre", "01:00", "nenhum"],
  ["41 w2", "Somar dois números", "parado, espera uma pessoa", "03:10", spent],
  ["42 w1", "Corrigir o preço", "interrompido", "02:30", spent],
  ["43 w1", "Ordenar a lista", "espera a revisão do PR", "03:00", spent],
].map(([work, title, state, since, cost]) => [
  `acme/app#${work}`,
  title!,
  state!,
  `2026-12-26 ${since} -03:00`,
  cost!,
]);
const ofEnded = [
  [
    "acme/app#45 w1",
    "Apagar a conta",
    "cancelado, com progresso por guardar",
    "2026-12-26 02:00 -03:00",
    spent,
  ],
  ["acme/app#41 w1", "Somar dois números", "cancelado", "2026-12-25 12:00 -03:00", spent],
  ["acme/app#39 w1", "Mudar a senha", "entregue", "2026-12-25 06:00 -03:00", spent],
];

test("the active ones, in the order of the queue, and why each one waits", async () => {
  const { views } = gathered();
  // The limit is not of them.
  const answer = await views().works({ ended: false, limit: 1 });
  expect(answer).toEqual({ kind: "read", view: { complete: true, blocks: [active(...ofActive)] } });
});

test.for([
  { limit: 3, more: [] },
  { limit: 2, more: [note("Só os 2 mais recentes. Para ver mais: `--limit`.")] },
  { limit: 1, more: [note("Só o mais recente. Para ver mais: `--limit`.")] },
])("the last $limit that ended, and whether there are more", async ({ limit, more }) => {
  const { view } = await gathered().views().works({ ended: true, limit });
  expect(view).toEqual({ complete: true, blocks: [ended(...ofEnded.slice(0, limit)), ...more] });
});

test("without any, and without a Controller", async () => {
  const { installationView, views } = installation();
  installationView.controller = { state: "stopped", end: null, at: null };
  const shown = async (isOfEnded: boolean) =>
    (await views().works({ ended: isOfEnded, limit: 50 })).view;
  expect(await shown(false)).toEqual({ complete: true, blocks: [stopped, active()] });
  expect(await shown(true)).toEqual({ complete: true, blocks: [stopped, ended()] });
});

test("a damaged one does not hide the others, and alone it never says that there is none", async () => {
  const { views, workSituation } = installation();
  const broken = { unit: sampleUnit, unreadable: true } as const;
  const warning = damaged(
    `O registro do Trabalho ${sampleUnit} está estragado. Siga «Registro estragado», no guia de instalação.`,
  );
  const shown = async () => (await views().works({ ended: false, limit: 50 })).view;
  workSituation.lists.active = [sampleWorks.active[0]!, broken];
  const rest = { ...active(ofActive[0]!), empty: null };
  expect(await shown()).toEqual({ complete: false, blocks: [rest, warning] });
  workSituation.lists.active = [broken];
  expect(await shown()).toEqual({ complete: false, blocks: [warning] });
});

test.for([
  {
    seconds: 59,
    costMicroUsd: 9999,
    unknownMessages: 0,
    text: "menos de 1 min, menos de US$ 0,01",
  },
  {
    seconds: 7500,
    costMicroUsd: 0,
    unknownMessages: 2,
    text: "2 h 5 min, 2 mensagens sem custo informado",
  },
  { seconds: 60, costMicroUsd: 12_500_000, unknownMessages: 0, text: "1 min, US$ 12,50" },
  { seconds: 60.1, costMicroUsd: 12_500_001, unknownMessages: 0, text: "2 min, US$ 12,51" },
  { seconds: 7140.1, costMicroUsd: 10_001, unknownMessages: 0, text: "2 h, US$ 0,02" },
])("what it spent: $text", async ({ text, ...one }) => {
  const { views, workSituation } = installation();
  workSituation.lists.active = [{ ...sampleWorks.active[1]!, spent: one }];
  const { view } = await views().works({ ended: false, limit: 50 });
  expect(view.blocks).toEqual([active([...ofActive[1]!.slice(0, 4), text])]);
});
