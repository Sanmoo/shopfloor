import type {
  KnownTicket,
  ObservedSource,
  Refusal,
  TicketEffect,
  TicketSituation,
} from "@factory/steering/api/ticket-situation";
import type { WorkStep } from "@factory/steering/api/work-situation";
import { damaged, facts, table } from "./blocks.ts";
import { noticesOf } from "./notices.ts";
import type { Common, Part } from "./screen.ts";

export type Tickets = Awaited<ReturnType<TicketSituation["list"]>>;

const damagedTicket = (reference: string) =>
  damaged(`O registro do Ticket ${reference} está estragado. `);

/** The ones that can be read, and a warning for each of the others. */
export const sorted = ({ tickets }: Tickets) => ({
  readable: tickets.flatMap((one) => ("unreadable" in one ? [] : one)),
  warnings: tickets.flatMap((one) => ("unreadable" in one ? damagedTicket(one.reference) : [])),
});

/** Why the ticket did not enter, and how to try again. */
export const refused = ({ text, howToRetry }: Refusal) => `${text} ${howToRetry}`;

const problemOf = ({ problem, discoverySuspended }: ObservedSource) =>
  [
    ...(problem ? [problem.text] : []),
    ...(discoverySuspended ? ["a busca de Tickets novos espera a cota"] : []),
  ].join("; ") || null;

/** `named`: the source that was asked for. */
export function tickets(
  answer: Tickets | null,
  { show }: Common,
  named: string | null,
): readonly Part[] {
  if (!answer) return ["Condução"];
  const { readable, warnings } = sorted(answer);
  // A name typed wrong would look like a source with nothing to do.
  const none =
    named !== null && answer.sources.length === 0
      ? `A Instalação não lê nenhuma fonte com o nome \`${named}\`.`
      : "Nenhum Ticket com label ou com Trabalho aberto.";
  return [
    table(
      "Fontes",
      ["Fonte", "Lida em", "Problema"],
      answer.sources.map((source) => [
        source.source,
        source.readAt === null ? "ainda não" : show(source.readAt),
        problemOf(source),
      ]),
    ),
    table(
      "Tickets",
      ["Ticket", "Aberto", "Recusas"],
      readable.map(({ ticket: { reference }, open, refusals }) => [
        reference,
        open && `w${open.cycle}`,
        refusals.map(refused).join(" ") || null,
      ]),
      {
        empty: warnings.length === 0 ? none : null,
      },
    ),
    ...warnings,
  ];
}

const outcomes: Record<NonNullable<KnownTicket["cycles"][number]["outcome"]>, string> = {
  delivered: "entregue",
  canceled: "cancelado",
};
const commandStates: Record<KnownTicket["commands"][number]["state"], string> = {
  received: "recebido",
  pending: "em andamento",
  accepted: "aceito",
  refused: "recusado",
};
export const effectTypes: Record<TicketEffect["type"], string> = {
  claim: "Reivindicação",
  notice: "Aviso",
  cancellation: "comentário de cancelamento",
  "admission-label": "retirar a label de admissão",
  close: "fechar o Ticket",
};
export const steps: Record<WorkStep, string> = {
  slot: "pedir a Vaga",
  "register-unit": "registrar o Trabalho",
  "start-run": "iniciar a execução",
  level: "mudar o controle da execução",
  reserve: "mudar o limite",
  environment: "entregar o ambiente",
  "check-again": "verificar a Parada de novo",
  "continue-from-safe-point": "continuar do último ponto guardado",
  block: "atualizar o comentário do PR",
  "end-unit": "informar o fim a Engenharia",
  "end-run-unit": "informar o fim a Execução",
  "release-slot": "devolver a Vaga",
  discard: "registrar o descarte",
  integration: "ler o PR",
  "read-change": "ler a Mudança",
};
const effectStates: Record<TicketEffect["state"], string> = {
  due: "a enviar",
  waiting: "esperando",
  uncertain: "sem resposta",
  exhausted: "parado, sem resposta depois de todas as consultas",
  failed: "falhou",
};

/** What the last reading said, and when it was. Without an answer now, what is known is as old as the last one that had it. */
function readingOf({ observedAt, reading: { state, fact } }: KnownTicket, show: Common["show"]) {
  const words: Record<typeof state, string> = {
    authorized: "autorizado, lido em",
    withdrawn: "autorização retirada, lido em",
    inconclusive: "sem leitura desde",
  };
  const said = observedAt === null ? "ainda não lido" : `${words[state]} ${show(observedAt)}`;
  return fact ? `${said}: ${fact.text}` : said;
}

/** `answer`: of a ticket that exists. `written`: what the team called it. */
export function ticket(
  answer: Awaited<ReturnType<TicketSituation["read"]>> | null,
  { show }: Common,
  written: string,
): readonly Part[] {
  if (!answer) return ["Condução"];
  if (answer.kind !== "known") return [damagedTicket(written)];
  const { ticket: known, source, cycles, refusals, waitsToEnter, commands, effects } = answer;
  return [
    facts(null, [
      ["Título", known.title],
      ["Endereço", { text: known.url, link: known.url }],
      ["Fonte", source],
      ["Leitura", readingOf(answer, show)],
      ...(waitsToEnter ? [["Espera para entrar", waitsToEnter.text] as const] : []),
    ]),
    ...noticesOf(answer, show),
    table(
      "Trabalhos",
      ["Trabalho", "Desfecho", "Fim"],
      cycles.map(({ cycle, outcome, endedAt }) => [
        `w${cycle}`,
        outcome ? outcomes[outcome] : "em aberto",
        endedAt && show(endedAt),
      ]),
    ),
    table(
      "Recusas",
      ["O que houve", "Como tentar de novo", "Desde"],
      refusals.map(({ text, howToRetry, since }) => [text, howToRetry, show(since)]),
    ),
    table(
      "Comandos",
      ["Quem", "Quando", "Texto", "Situação", "Resultado"],
      commands.map(({ by, at, text, state, result }) => [
        by,
        show(at),
        text,
        commandStates[state],
        result,
      ]),
    ),
    table(
      "Pendências no Ticket",
      ["O quê", "Situação", "Próxima tentativa", "Motivo"],
      effects.map(({ type, state, nextAt, fact }) => [
        effectTypes[type],
        effectStates[state],
        nextAt && show(nextAt),
        fact && fact.text,
      ]),
    ),
  ];
}
