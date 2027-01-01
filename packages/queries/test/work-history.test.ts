import type {
  RecordedInvocation,
  RecordedOccurrence,
  RecordedRun,
} from "@factory/execution/api/run-history";
import { sampleHistory } from "@factory/execution/api-test/run-history";
import { sampleUnit } from "@factory/steering/api-test/work-situation";
import { expect, test } from "vitest";
import type { Block } from "../src/api/types.ts";
import { damaged, facts, installation, table } from "./queries.ts";

type Known = Extract<RecordedRun, { readonly unreadable: false }>;

const exporting = (session: string) =>
  `factory session 019438a1-0000-7000-8000-0000000000${session} export <arquivo>`;
const uuid = (end: string) => `5a1e0c4d-0000-4000-8000-0000000000${end}`;
const at = (time: string) => `2026-12-30 ${time} -03:00`;
const untilItEnds = "a Sessão só é guardada quando a invocação termina";
const definition = "acme/definitions@4f1c2a9d0b6e8f7a3c5d1e2f4a6b8c0d2e4f6a8b";

const activities = (number: number, ...rows: string[][]) =>
  table(
    `Atividades · execução ${number}`,
    ["Atividade", "Situação", "Tentativas", "Gasto", "Aceita em"],
    rows,
  );
/** Each row with what is below it. */
const invocations = (number: number, ...rows: [string[], string][]) =>
  table(
    `Invocações · execução ${number}`,
    [
      "Atividade",
      "Tentativa",
      "Por que terminou",
      "Tempo",
      "Modelo",
      "Começo",
      "Fim",
      "Ferramentas",
      "Invocação",
    ],
    rows.map(([row]) => row),
    {
      main: "Por que terminou",
      empty: "Nenhum agente começou.",
      next: rows.map(([, next]) => next),
    },
  );
const subagents = (number: number, ...rows: [string[], string][]) =>
  table(
    `Subagentes · execução ${number}`,
    ["Agente", "Atividade", "Desfecho", "Tempo", "Modelo", "Começo"],
    rows.map(([row]) => row),
    { main: "Desfecho", empty: "Nenhum subagente.", next: rows.map(([, next]) => next) },
  );
const result = (step: string, ...lines: string[]): Block => ({
  kind: "text",
  heading: `Resultado de ${step} · execução 1`,
  text: lines.join("\n"),
});

async function shown(runs: readonly RecordedRun[]) {
  const { runHistory, views } = installation();
  runHistory.kept.set(sampleUnit, runs);
  const answer = await views().workHistory({ unit: sampleUnit });
  if (answer.kind !== "read") throw new Error(answer.text);
  return answer.view;
}

test("how each agent ended and how to get its conversation, or why there is none, around a damaged run", async () => {
  const opus = "claude-opus-5-5";
  const sonnet = "claude-sonnet-5-6";
  const cost = "30 min, US$ 3,20 + 1 mensagem sem custo informado";
  const failed = "o modelo falhou ou ficou sem cota";
  const ofCut = "bash 1, delegate 1";
  const ofOpen = "bash 2, delegate 1";
  const cut = "a execução foi interrompida ou encerrada";
  const tools = "bash 12, edit 4, delegate 2, deliverResult 2";
  expect(await shown(sampleHistory)).toEqual({
    complete: false,
    blocks: [
      facts("Execução 1", {
        Identidade: "9b3e0c4d-0000-4000-8000-0000000000a1",
        Entrada: "implementação",
        Definição: definition,
        Processo: "standard",
        Situação: "concluída",
        Começo: at("07:00"),
        Fim: at("08:02"),
        Gasto: cost,
      }),
      activities(
        1,
        ["build", "aceita", "2", cost, at("08:00")],
        ["publish", "aceita", "1", "nenhum", at("08:01")],
      ),
      result("build", "title: Soma dois números", "body: Closes #41", "alerts: Falta o changelog."),
      subagents(
        1,
        [["spec-reviewer", "build", "terminou", "5 min", sonnet, at("07:20")], exporting("d1")],
        [
          ["spec-reviewer", "build", "falhou", "1 min", "nenhum disponível", at("07:26")],
          "não há Sessão",
        ],
      ),
      invocations(
        1,
        [["build", "1", "não começou", "—", opus, "—", "—", "—", uuid("b0")], "não há Sessão"],
        [
          ["build", "1", failed, "1 min", opus, at("07:05"), at("07:06"), "read 1", uuid("b1")],
          "a Sessão não está mais guardada",
        ],
        [
          ["build", "2", "entregou", "29 min", opus, at("07:10"), at("07:40"), tools, uuid("b2")],
          exporting("c1"),
        ],
      ),
      damaged(
        `O registro da execução 2, ${uuid("a2")}, está estragado. Siga «Registro estragado», no guia de instalação.`,
      ),
      facts("Execução 3", {
        Identidade: uuid("a3"),
        Entrada: "implementação",
        Definição: definition,
        Processo: "standard",
        Situação: "em curso",
        Começo: at("09:00"),
        Fim: "ainda não",
        Gasto: "10 min, US$ 0,90",
      }),
      activities(3, ["build", "em curso", "1", "10 min, US$ 0,90", "—"]),
      subagents(
        3,
        [["spec-reviewer", "build", "interrompido", "4 min", sonnet, at("09:10")], exporting("d3")],
        [["spec-reviewer", "build", "em curso", "—", sonnet, at("09:21")], untilItEnds],
      ),
      invocations(
        3,
        [
          ["build", "1", cut, "9 min", opus, at("09:05"), at("09:14"), ofCut, uuid("b3")],
          "a Sessão guardada foi alterada",
        ],
        [["build", "1", "em curso", "—", opus, at("09:20"), "—", ofOpen, uuid("b4")], untilItEnds],
      ),
    ],
  });
});

const [sample] = sampleHistory as readonly [Known];
const only = (change: Partial<RecordedOccurrence>): Known => ({
  ...sample,
  occurrences: [{ ...sample.occurrences[0]!, result: null, ...change }],
});

test("before any agent, it says that there is none", async () => {
  const run = only({ state: "due", spent: { ...sample.spent, seconds: 0 }, attempts: [] });
  const { blocks } = await shown([run]);
  const cost = "US$ 3,20 + 1 mensagem sem custo informado";
  expect(blocks.slice(1)).toEqual([
    activities(1, ["build", "devida", "—", cost, at("08:00")]),
    subagents(1),
    invocations(1),
  ]);
});

/** The run with only this agent, in the place of the last one. */
const withAgent = (change: Partial<RecordedInvocation>) => {
  const [last] = sample.occurrences[0]!.attempts[1]!.invocations;
  return only({
    state: "stopped",
    attempts: [{ number: 1, invocations: [{ ...last!, ...change }] }],
  });
};

test("why the Builder failed: what it delivered was refused, and its conversation can be exported", async () => {
  const { blocks } = await shown([withAgent({ end: "output-rejected" })]);
  // It is the last thing of the screen, and so the one that is in sight.
  expect(blocks.at(-1)).toMatchObject({
    rows: [{ cells: { 2: { text: "entregou fora da forma" } }, next: [exporting("c1")] }],
  });
});

test("while an agent goes on: one subagent that ended, whose conversation is not kept yet, and another that has no model yet", async () => {
  const [ended] = sample.occurrences[0]!.attempts[1]!.invocations[0]!.delegations;
  const begun = { ...ended!, session: null, model: null, to: null, outcome: null };
  const delegations = [{ ...ended!, session: null }, begun];
  const { blocks } = await shown([
    withAgent({ end: null, session: { session: null, code: null }, delegations }),
  ]);
  expect(blocks.at(-2)).toMatchObject({
    rows: [
      { cells: { 2: { text: "terminou" } }, next: [untilItEnds] },
      { cells: { 2: { text: "em curso" }, 4: { text: "—" } }, next: [untilItEnds] },
    ],
  });
});

test("the result goes whole, each text with its name, and a list without any says so", async () => {
  const body = "Closes #41\n\n  factory ticket acme/app#41 cancel";
  const run = only({ result: { body, alerts: [], count: 2, notes: ["one", "two"] } });
  expect((await shown([run])).blocks.at(2)).toEqual(
    result("build", `body: ${body}`, "alerts: nenhum", "count: 2", "notes: one", "notes: two"),
  );
});

test("a Work that does not exist, or where nothing began", async () => {
  const { runHistory, views } = installation();
  runHistory.kept.clear();
  const text = "Nenhuma execução deste Trabalho começou, ou ele não existe.";
  const answer = await views().workHistory({ unit: sampleUnit });
  expect(answer).toEqual({ kind: "unknown", text });
});
