import type {
  RecordedInvocation,
  RecordedOccurrence,
  RecordedRun,
  RunHistory,
} from "@factory/execution/api/run-history";
import type { RunState } from "@factory/execution/api/run-situation";
import type { EndCause, Entry, Value } from "@factory/execution/api/types";
import type { Block } from "./api/types.ts";
import { damaged, facts, table } from "./blocks.ts";
import type { Common, Part } from "./screen.ts";
import { spentOn, timeSpent } from "./spent.ts";
import { occurrences } from "./work.ts";

const entries: Record<Entry, string> = { implement: "implementação" };
const runStates: Record<RunState, string> = {
  open: "em curso",
  ending: "terminando",
  concluded: "concluída",
  ended: "encerrada",
};
const ends: Record<EndCause, string> = {
  delivered: "entregou",
  "output-rejected": "entregou fora da forma",
  level: "a execução foi interrompida ou encerrada",
  installation: "a Instalação parou",
  "occurrence-time": "o tempo da atividade acabou",
  "occurrence-cost": "o custo da atividade chegou ao limite",
  "reserve-time": "o tempo da execução acabou",
  "reserve-cost": "o custo da execução chegou ao limite",
  "not-preserved": "o progresso não foi guardado",
  "sandbox-lost": "a Sandbox sumiu",
  "sandbox-silent": "a Sandbox não respondeu",
  "provider-failed": "o modelo falhou ou ficou sem cota",
  "delegate-quota": "um subagente ficou sem cota",
  "agent-ended": "o agente saiu sem entregar",
  "not-started": "não começou",
  "integrity-lost": "o código foi recusado",
  "internal-failure": "defeito da Factory",
  "controller-gone": "o Controlador caiu",
};
const outcomes: Record<
  NonNullable<RecordedInvocation["delegations"][number]["outcome"]>,
  string
> = { completed: "terminou", failed: "falhou", interrupted: "interrompido" };

type Session = RecordedInvocation["session"];
const withoutSession: Record<NonNullable<Session["code"]>, string> = {
  "session-missing": "não há Sessão",
  "session-altered": "a Sessão guardada foi alterada",
  "session-unreadable": "a Sessão guardada não pode ser lida",
};

/** What exports the conversation, or why nobody can. */
function exportOf({ session, code }: Session): string {
  if (code === "session-missing" && session !== null) return "a Sessão não está mais guardada";
  if (code !== null) return withoutSession[code];
  return session === null
    ? "a Sessão só é guardada quando a invocação termina"
    : `factory session ${session} export <arquivo>`;
}

type Known = Extract<RecordedRun, { readonly unreadable: false }>;
type Show = Common["show"];
type Period = { readonly from: string; readonly to: string | null };

const secondsOf = ({ from, to }: Period) => Temporal.Instant.from(from).until(to!).total("seconds");

/** null: it goes on, and only its activity says what it spent until now. */
const timeIn = (periods: readonly Period[]) =>
  periods.some(({ to }) => to === null)
    ? null
    : timeSpent(periods.reduce((sum, period) => sum + secondsOf(period), 0));

const runIn = (run: Known, number: number, show: Show) =>
  facts(`Execução ${number}`, [
    ["Identidade", run.run],
    ["Entrada", entries[run.entry]],
    ["Definição", run.definition],
    ["Processo", run.process],
    ["Situação", runStates[run.state]],
    ["Começo", show(run.startedAt)],
    ["Fim", run.finishedAt === null ? "ainda não" : show(run.finishedAt)],
    ["Gasto", spentOn(run.spent)],
  ]);

const activitiesIn = (run: Known, title: string, show: Show) =>
  table(
    title,
    ["Atividade", "Situação", "Tentativas", "Gasto", "Aceita em"],
    run.occurrences.map(({ step, state, attempts, spent, acceptedAt }) => [
      step,
      occurrences[state],
      attempts.length === 0 ? null : String(attempts.length),
      spentOn(spent),
      acceptedAt && show(acceptedAt),
    ]),
  );

const invocationsOf = ({ occurrences: all }: Known) =>
  all.flatMap(({ step, attempts }) =>
    attempts.flatMap(({ number, invocations }) =>
      invocations.map((invocation) => ({ step, number, invocation })),
    ),
  );

function invocationsIn(run: Known, title: string, show: Show) {
  const all = invocationsOf(run);
  return table(
    title,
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
    all.map(({ step, number, invocation: { invocation, model, turns, end, calls } }) => {
      const [first, last] = [turns[0], turns.at(-1)];
      return [
        step,
        String(number),
        end === null ? "em curso" : ends[end],
        timeIn(turns),
        model,
        first ? show(first.from) : null,
        last?.to ? show(last.to) : null,
        calls.map(({ tool, count }) => `${tool} ${count}`).join(", ") || null,
        invocation,
      ];
    }),
    {
      main: "Por que terminou",
      empty: "Nenhum agente começou.",
      next: all.map(({ invocation }) => exportOf(invocation.session)),
    },
  );
}

function subagentsIn(run: Known, title: string, show: Show) {
  const all = invocationsOf(run).flatMap(({ step, invocation: { delegations, session } }) =>
    delegations.map((delegation) => ({
      ...delegation,
      step,
      // They are kept when the invocation ends.
      isOver: session.session !== null || session.code !== null,
    })),
  );
  return table(
    title,
    ["Agente", "Atividade", "Desfecho", "Tempo", "Modelo", "Começo"],
    all.map(({ agent, step, outcome, model, from, to }) => [
      agent,
      step,
      outcome === null ? "em curso" : outcomes[outcome],
      timeIn([{ from, to }]),
      model ?? (outcome === "failed" ? "nenhum disponível" : null),
      show(from),
    ]),
    {
      main: "Desfecho",
      empty: "Nenhum subagente.",
      next: all.map(({ session, isOver }) =>
        exportOf({ session, code: session === null && isOver ? "session-missing" : null }),
      ),
    },
  );
}

/** One for each text in a list. */
function textsOf(value: Value): readonly string[] {
  const all = [value].flat();
  if (all.length === 0) return ["nenhum"];
  return all.map((each) => (typeof each === "string" ? each : JSON.stringify(each)));
}

const resultIn = ({ result }: RecordedOccurrence, title: string): readonly Block[] => {
  const lines = Object.entries(result ?? {}).flatMap(([name, value]) =>
    textsOf(value).map((text) => `${name}: ${text}`),
  );
  return lines.length > 0 ? [{ kind: "text", heading: title, text: lines.join("\n") }] : [];
};

/** Every run of a Work, the last one at the end. In each one, the last agent too: that is where a terminal stops. */
export function workHistory(
  answer: Extract<Awaited<ReturnType<RunHistory["read"]>>, { kind: "read" }> | null,
  { show }: Common,
): readonly Part[] {
  if (!answer) return ["Execução"];
  return answer.runs.flatMap((run, index) => {
    const number = index + 1;
    if (run.unreadable)
      return damaged(`O registro da execução ${number}, ${run.run}, está estragado. `);
    const titled = (title: string) => `${title} · execução ${number}`;
    return [
      runIn(run, number, show),
      activitiesIn(run, titled("Atividades"), show),
      ...run.occurrences.flatMap((each) => resultIn(each, titled(`Resultado de ${each.step}`))),
      subagentsIn(run, titled("Subagentes"), show),
      invocationsIn(run, titled("Invocações"), show),
    ];
  });
}
