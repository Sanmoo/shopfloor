import { showInstant } from "@factory/shared/display-time";
import type { WorkStep } from "../../api/work-situation.ts";
import type { Fact } from "../ticket/observation.ts";
import { commandLine } from "./command.ts";

const steps: Readonly<Record<WorkStep, string>> = {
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

/** Why a step fails. */
export const stepFacts = {
  /** `code`: what the other module answered. */
  refused: (step: WorkStep, code: string): Fact => ({
    code: "refused",
    text: `${steps[step]} foi recusado: ${code}`,
  }),
  /** Also an answer, and nobody would understand its code. */
  unread: (step: WorkStep): Fact => ({
    code: "refused",
    text: `${steps[step]} não deu: outro módulo não consegue ler o registro deste Trabalho`,
  }),
  inconclusive: (step: WorkStep): Fact => ({
    code: "inconclusive",
    text: `${steps[step]} não teve resposta`,
  }),
  /** The pull request was merged, and nobody knows where. */
  undetermined: (step: WorkStep): Fact => ({
    code: "undetermined",
    text: `${steps[step]} ainda não disse em que branch ele foi integrado`,
  }),
  internalFailure: (step: WorkStep): Fact => ({
    code: "internal-failure",
    text: `um defeito da Factory impede ${steps[step]}`,
  }),
  conflict: (step: WorkStep): Fact => ({
    code: "conflict",
    text: `${steps[step]} parou: a identidade já foi usada com outro conteúdo`,
  }),
} as const;

/** The Installation does nothing new. */
export const isStoppingFact: Fact = {
  code: "operating-condition",
  text: "a Instalação está parando",
};

/** Why a run did not begin yet. */
export const waitFacts = {
  /** `number`: 1, of `a1`. */
  noticeOpen: (number: number): Fact => ({
    code: "notice-open",
    text: `a${number} espera uma pessoa`,
  }),
  previousEnding: { code: "previous-ending", text: "a execução anterior ainda está parando" },
  /** `retryAt`: null when only a person makes it go on. `ticket`: its reference. */
  stepFailed: (step: WorkStep, retryAt: string | null, ticket: string): Fact => ({
    code: "step-failed",
    text:
      retryAt === null
        ? `${steps[step]} parou, e só \`${commandLine(ticket, "check")}\` tenta de novo`
        : `${steps[step]} falhou; nova tentativa em ${showInstant(retryAt, "UTC")}`,
  }),
  ticketsUnread: {
    code: "tickets-unread",
    text: "a Factory ainda não leu os Tickets desde que partiu",
  },
  configurationUnavailable: {
    code: "configuration-unavailable",
    text: "não há Configuração aplicada legível",
  },
  /** `first`: as the team knows it, `acme/app#41 w1`. */
  behind: (first: string): Fact => ({
    code: "behind",
    text: `espera ${first}, que está na frente`,
  }),
  slot: { code: "slot", text: "não há Vaga livre" },
} as const;

/** What became of something that the Factory writes in the ticket. */
export const effectFacts = {
  uncertain: { code: "uncertain", text: "a Factory ainda não sabe se saiu" },
  exhausted: { code: "exhausted", text: "as consultas acabaram sem resposta" },
  /** `message`: what GitHub said. */
  refused: (message: string): Fact => ({
    code: "refused",
    text: `o GitHub recusou: ${message}`,
  }),
} as const;

/** Of a Work that waits for the review. `readAt`: null when nobody ever read its pull request. */
export const unreadReviewText = (readAt: string | null): string =>
  readAt === null
    ? "o PR ainda não foi lido"
    : `o PR não é lido desde ${showInstant(readAt, "UTC")}`;
