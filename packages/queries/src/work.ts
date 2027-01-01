import type { KnownRun, OccurrenceState, RunSituation } from "@factory/execution/api/run-situation";
import type { OwnerResources, ResourceView } from "@factory/resources/api/owner-resources";
import type { TicketSituation } from "@factory/steering/api/ticket-situation";
import type { KnownWork, WorkSituation } from "@factory/steering/api/work-situation";
import type { Block } from "./api/types.ts";
import { damaged, facts, lineToCopy, note, table } from "./blocks.ts";
import {
  type Change,
  codeOf,
  commentOf,
  keptOf,
  onlyByCheck,
  pullRequestOf,
  type Readiness,
} from "./change.ts";
import { noticesOf } from "./notices.ts";
import type { Common, Part } from "./screen.ts";
import { minutesSpent, money, moneySpent } from "./spent.ts";
import { steps } from "./tickets.ts";
import { outcomes } from "./works.ts";

/** What each part says of a Work. null: it did not answer. */
export type WorkAnswers = {
  readonly unit: string;
  readonly work: Awaited<ReturnType<WorkSituation["read"]>> | null;
  readonly change: Change;
  readonly readiness: Readiness;
  readonly resources: Awaited<ReturnType<OwnerResources["read"]>> | null;
  /** undefined: Steering did not say which one it is. */
  readonly ticket: Awaited<ReturnType<TicketSituation["read"]>> | null | undefined;
  /** undefined: there is none now. */
  readonly run: Awaited<ReturnType<RunSituation["read"]>> | null | undefined;
};

export const occurrences: Record<OccurrenceState, string> = {
  due: "devida",
  "in-progress": "em curso",
  waiting: "em espera",
  stopped: "parada",
  done: "aceita",
  superseded: "superada",
};
const resourceStates: Record<ResourceView["state"], string> = {
  requested: "pedido",
  active: "ativo",
  ending: "em encerramento",
  ended: "encerrado, e a máquina parada pode ter ficado no provedor",
  "not-created": "não criado",
  absent: "não existe mais",
};
const protections: Record<ResourceView["openProtections"][number], string> = {
  use: "uso",
  preservation: "preservação",
};

const knownIn = <Answer extends { readonly kind: string }>(answer: Answer | null | undefined) =>
  answer?.kind === "known" ? (answer as Extract<Answer, { kind: "known" }>) : null;

type Rows = Parameters<typeof facts>[1];

/** What Steering says of it. */
function rowsOfWork({ cycle, status, outcome }: KnownWork, show: Common["show"]): Rows {
  return [
    ["Trabalho", `w${cycle}`],
    ["Estado", status.text],
    ["Desde", show(status.since)],
    ...(outcome ? [["Desfecho", `${outcomes[outcome.kind]}: ${outcome.cause.text}`] as const] : []),
  ];
}

function rowsOfTicket(answer: WorkAnswers["ticket"], show: Common["show"]): Rows {
  const ticket = knownIn(answer);
  if (!ticket) return [];
  return [["Ticket lido em", ticket.observedAt === null ? "ainda não" : show(ticket.observedAt)]];
}

/** As the CLI reads it. */
const nameOf = ({ ticket, cycle }: KnownWork) => `'${ticket.reference}' w${cycle}`;

/** What was made of the code. Before Steering registers the Work in Engineering, `change` is `unknown-unit`. */
function rowsOfCode({ unit, work, change, readiness }: WorkAnswers, show: Common["show"]): Rows {
  const known = knownIn(work);
  // Without Steering, nobody knows whether it is over.
  const none = known && !known.outcome ? "ainda não" : "nenhum";
  const nothing: Rows = [
    ["PR", none],
    ["Código", none],
  ];
  if (change?.kind === "unknown-unit" && known) return nothing;
  const ofChange = knownIn(change);
  if (!ofChange) return [];
  const named = known ? nameOf(known) : unit;
  const kept = keptOf(ofChange);
  return [
    ["PR", pullRequestOf(ofChange, knownIn(readiness), show) ?? none],
    kept === null ? ["Código", none] : ["Código", kept, [`factory work ${named} export <pasta>`]],
  ];
}

function startOf(answers: WorkAnswers, { show }: Common): Block {
  const known = knownIn(answers.work);
  return facts(null, [
    ...(known
      ? [
          ["Ticket", `${known.ticket.reference} ${known.ticket.title}`] as const,
          ...rowsOfTicket(answers.ticket, show),
          ...rowsOfWork(known, show),
        ]
      : [["Trabalho", answers.unit] as const]),
    ...rowsOfCode(answers, show),
  ]);
}

const spentIn = ({ spent, limits, balance }: KnownWork) =>
  table(
    "Gasto",
    ["", "Gasto", "Limite", "Saldo"],
    [
      [
        "Tempo",
        minutesSpent(spent.seconds) ?? "nenhum",
        `${limits.minutes} min`,
        `${balance.minutes} min`,
      ],
      [
        "Dinheiro",
        moneySpent(spent) ?? "nenhum",
        money(limits.costMicroUsd),
        money(balance.costMicroUsd),
      ],
    ],
  );

const queueIn = ({ queue }: KnownWork): readonly Block[] =>
  queue
    ? [
        facts("Fila", [
          ["Lugar", queue.position === null ? "não disputa agora" : String(queue.position)],
          ["Espera", queue.waitsFor?.text ?? "a Vaga, que a Factory ainda não pediu"],
        ]),
      ]
    : [];

const allOf = (causes: readonly { readonly text: string }[]) =>
  causes.map(({ text }) => text).join(" ") || null;

type Shown = Pick<KnownRun, "occurrences" | "stops" | "native">;
const notBegun: Shown = { occurrences: [], stops: [], native: [] };

/** Why the publication does not leave, which no answer of its own says: nothing does while nobody can read the ticket, which authorizes it. */
function waitOfPublication({ unit, ticket }: WorkAnswers, { native }: Shown): string | null {
  const known = knownIn(ticket);
  const isPublishing = native.some(({ answer }) => answer === "under-way");
  return isPublishing && known?.openUnit === unit && known.reading.state === "inconclusive"
    ? `Espera o GitHub: ${known.reading.fact!.text}.`
    : null;
}

/** `wait`: of the activity in progress. */
function runIn(
  { occurrences: all, stops }: Shown,
  wait: string | null,
  show: Common["show"],
): Block {
  const causesAt = (position: string | null) =>
    stops
      .filter((stop) => stop.position === position)
      .flatMap(({ causes }) => causes.map(({ fact }) => fact));
  return table(
    "Execução em curso",
    ["Atividade", "Situação", "Desde", "Motivo"],
    [
      ...all.map(({ position, step, state, since, delay }) => [
        step,
        occurrences[state],
        show(since),
        allOf([...causesAt(position), ...(delay ? [delay.reason] : [])]) ??
          (state === "in-progress" ? wait : null),
      ]),
      ...stops
        .filter(({ position }) => position === null)
        .map(({ openedAt, causes }) => [
          "a execução inteira",
          occurrences.stopped,
          show(openedAt),
          allOf(causes.map(({ fact }) => fact)),
        ]),
    ],
    { empty: "Ainda não começou." },
  );
}

function runOf(answers: WorkAnswers, { show }: Common): readonly Part[] {
  const { run } = answers;
  if (run === undefined) return [];
  if (run === null) return ["Execução"];
  if (run.kind === "unreadable")
    return [damaged("O registro da execução deste Trabalho está estragado. ")];
  const known = run.kind === "known" ? run : notBegun;
  return [runIn(known, waitOfPublication(answers, known), show)];
}

/** Only when its line has something to show: some run began, and Execution answers. */
function historyOf({ run }: WorkAnswers, known: KnownWork): readonly Block[] {
  const hasSpent = Object.values(known.spent).some((each) => each > 0);
  const hasBegun = run !== null && (run?.kind === "known" || hasSpent);
  const line = `factory work ${nameOf(known)} --history`;
  return hasBegun ? [note("O que os agentes fizeram:"), lineToCopy(line)] : [];
}

const sandboxes = (resources: readonly ResourceView[]) =>
  table(
    "Sandboxes",
    ["Recurso", "Provedor", "Situação", "Proteções abertas", "O que falta"],
    resources.map(({ resource, provider, state, openProtections, waiting }) => [
      resource,
      provider,
      resourceStates[state],
      openProtections.map((each) => protections[each]).join(", ") || null,
      allOf(waiting),
    ]),
  );

/** The notices are of the ticket, and so they are only of the Work that it has open. */
function noticesIn({ unit, ticket }: WorkAnswers, { show }: Common): readonly Part[] {
  if (!ticket) return ["Condução"];
  const known = knownIn(ticket);
  if (!known) return [damaged("O registro do Ticket deste Trabalho está estragado. ")];
  if (known.openUnit !== unit) return [];
  // All the lines come together, right below.
  return noticesOf({ notices: known.notices.map((each) => ({ ...each, acts: [] })) }, show);
}

/** `line`: one for its ticket, if the records take it. */
type Line = (text: string) => readonly string[];

function stepsIn({ steps: failing, discards }: KnownWork, { show }: Common, line: Line) {
  return [
    table(
      "Passos que falharam",
      ["Passo", "Falhas", "Próxima tentativa", "Motivo"],
      failing.map(({ step, failures, nextAt, fact }) => [
        steps[step],
        String(failures),
        nextAt === null ? onlyByCheck : show(nextAt),
        fact.text,
      ]),
      { next: failing.map(({ nextAt }) => (nextAt === null ? line("check") : [])) },
    ),
    table(
      "Descartes",
      ["Quando", "Quem", "Commit"],
      discards.flatMap(({ at, by, lost }) =>
        (lost.length > 0 ? lost : [null]).map((commit) => [show(at), by, commit]),
      ),
    ),
  ];
}

function strayIn({ strayIntegration }: KnownWork): readonly Block[] {
  if (!strayIntegration) return [];
  const { pullRequest, branch } = strayIntegration;
  const text = `O PR #${pullRequest} foi integrado em \`${branch}\`, fora do destino. Não conta como entrega.`;
  return [{ kind: "note", tone: "warn", text }];
}

/** Why it waits, and what to do. */
const waitIn = (known: KnownWork, answers: WorkAnswers, common: Common): readonly Part[] => [
  ...strayIn(known),
  ...noticesIn(answers, common),
  ...(known.acts.length > 0
    ? [note("O que você pode mandar:"), lineToCopy(known.acts.join("\n"))]
    : []),
  spentIn(known),
  ...queueIn(known),
  table(
    "Restrições",
    ["O quê", "Desde"],
    known.restrictions.map(({ text, since }) => [text, common.show(since)]),
  ),
  ...runOf(answers, common),
  ...historyOf(answers, known),
];

/** What keeps Engineering from saying everything. */
function lackingIn({ work, change, readiness }: WorkAnswers): readonly Part[] {
  if (!change || !readiness) return ["Engenharia"];
  if ([change.kind, readiness.kind].includes("unreadable"))
    return [damaged("O registro deste Trabalho, em Engenharia, está estragado. ")];
  const isUnknown = change.kind === "unknown-unit" && work?.kind !== "known";
  return isUnknown ? [note("Engenharia não conhece este Trabalho.")] : [];
}

function codeIn({ work, change, readiness }: WorkAnswers, { show }: Common, line: Line) {
  const ofWork = knownIn(work);
  const ofChange = knownIn(change);
  const ofReadiness = knownIn(readiness);
  // While the Work is open, its notice has the lines. After that, no notice is left to have them.
  const toSave = ofWork?.outcome ? [...line("check"), ...line(`w${ofWork.cycle} discard`)] : [];
  return [
    ...(ofReadiness ? commentOf(ofReadiness) : []),
    ...(ofChange ? codeOf(ofChange, show, { check: line("check"), toSave }) : []),
  ];
}

function lackingSteering({ work: answer }: WorkAnswers): readonly Part[] {
  if (!answer) return ["Condução"];
  return answer.kind === "unreadable"
    ? [damaged("O registro deste Trabalho, em Condução, está estragado. ")]
    : [];
}

export function work(answers: WorkAnswers, common: Common): readonly Part[] {
  const { resources } = answers;
  const known = knownIn(answers.work);
  const line: Line = (text) =>
    // Closed records refuse it.
    known && !common.installation?.closedAt
      ? [`factory ticket '${known.ticket.reference}' ${text}`]
      : [];
  return [
    ...lackingSteering(answers),
    startOf(answers, common),
    ...lackingIn(answers),
    ...(known ? waitIn(known, answers, common) : []),
    ...codeIn(answers, common, line),
    ...(resources ? [sandboxes(resources.resources)] : ["Recursos" as const]),
    ...(known ? stepsIn(known, common, line) : []),
  ];
}
