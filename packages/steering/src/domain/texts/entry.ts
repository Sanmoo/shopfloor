import { showInstant } from "@factory/shared/display-time";
import type { Fact, ForeignPullRequest } from "../ticket/observation.ts";
import { inOneLine, quoted } from "./parts.ts";

/** Why a ticket may not enter, with what the team does about it. */
export type Reason = Fact & { readonly howToRetry: string };

/** Of a canceled Work of the same ticket. */
type PreviousPullRequest = { readonly cycle: number; readonly url: string };

const alone = "A Factory confere de novo sozinha. Não mexa na label.";
const another = "Abra outro Ticket.";

export const refusals = {
  alreadyDelivered: (pullRequestUrl: string): Reason => ({
    code: "already-delivered",
    text: `Este Ticket já foi entregue pelo PR ${pullRequestUrl}. Para uma demanda nova, abra outro Ticket.`,
    howToRetry: another,
  }),
  previousOpen: ({ cycle, url }: PreviousPullRequest): Reason => ({
    code: "previous-pr-open",
    text: `O PR ${url}, do Trabalho w${cycle} cancelado, continua aberto. Feche-o para a Factory começar de novo. Se ele for integrado, o Ticket conta como entregue.`,
    howToRetry: alone,
  }),
  previousUncertain: (cycle: number): Reason => ({
    code: "previous-publish-uncertain",
    text: `A Factory ainda não sabe se o Trabalho w${cycle} chegou a publicar um PR. Quem administra a Instalação resolve pela CLI.`,
    howToRetry: alone,
  }),
  previousUnknown: ({ cycle, url }: PreviousPullRequest): Reason => ({
    code: "previous-integration-unknown",
    text: `O PR ${url}, do Trabalho w${cycle}, foi integrado, e a Factory não conseguiu confirmar em que branch. Para uma demanda nova, abra outro Ticket.`,
    howToRetry: another,
  }),
  hasSubIssues: {
    code: "has-sub-issues",
    text: "Este Ticket tem sub-issues, abertas ou fechadas. Ponha a label nas que faltam fazer, ou separe-as deste Ticket.",
    howToRetry: "A Factory confere de novo sozinha. Não mexa na label deste Ticket.",
  },
  claimedByPullRequest: ({ url, isMerged }: ForeignPullRequest): Reason => ({
    code: "claimed-by-pr",
    ...(isMerged
      ? {
          text: `O PR ${url}, já integrado, diz que resolveu este Ticket. Para o que falta, abra outro Ticket.`,
          howToRetry: another,
        }
      : {
          text: `O PR ${url} já diz que resolve este Ticket. Feche-o ou retire a ligação.`,
          howToRetry: alone,
        }),
  }),
  otherHistory: {
    code: "other-history",
    text: "Este Ticket tem histórico de outra Instalação ou de outra versão da Factory. Abra outro Ticket.",
    howToRetry: another,
  },
  tooManyComments: {
    code: "too-many-comments",
    text: "Este Ticket tem mais de 1 000 comentários, e a Factory não os lê todos. Abra outro Ticket.",
    howToRetry: another,
  },
  changedAfterLabel: (account: string | null, label: string): Reason => ({
    code: "changed-after-label",
    text: `${
      account === null
        ? "O GitHub não diz quando a label foi posta, e quem abriu este Ticket não é do time."
        : `${quoted(account)}, que não é do time, mudou este Ticket depois da label.`
    } Leia o texto de agora. Se ele serve, retire a label ${quoted(label)} e ponha-a de novo.`,
    howToRetry: "Retire a label e ponha-a de novo.",
  }),
  reservedMarker: (line: string): Reason => ({
    code: "reserved-marker",
    text: `O texto deste Ticket tem um marcador da Factory que ela não publicou. Retire a linha ${quoted(line)}.`,
    howToRetry: alone,
  }),
} as const;

/** Why it did not enter yet, when nobody has anything to correct in it. */
export const waits = {
  definitionUnavailable: {
    code: "definition-unavailable",
    text: "não há Definição aplicada legível",
  },
  labelBeingRemoved: {
    code: "label-being-removed",
    text: "a Factory ainda está retirando a label do ciclo anterior",
  },
  /** `refusal`: what GitHub said. null: it did not confirm it, and nobody tries any more. `line`: what tries again. */
  labelNotRemoved: (refusal: string | null, line: string): Fact => ({
    code: "label-being-removed",
    text: `${
      refusal === null
        ? "a Factory não conseguiu confirmar a retirada da label do ciclo anterior"
        : `o GitHub recusou retirar a label do ciclo anterior: ${inOneLine(refusal).replace(/\.$/, "")}`
    }. Para tentar de novo: \`${line}\``,
  }),
  previousUndetermined: (cycle: number): Fact => ({
    code: "integration-undetermined",
    text: `a Factory confere se o PR de w${cycle} foi integrado`,
  }),
  previousUnread: (cycle: number, retryAt: string): Fact => ({
    code: "reading-failed",
    text: `a Factory não conseguiu ler o que o Trabalho w${cycle} deixou; nova tentativa em ${showInstant(retryAt, "UTC")}`,
  }),
  readingFailed: (retryAt: string): Fact => ({
    code: "reading-failed",
    text: `a leitura do Ticket falhou; nova tentativa em ${showInstant(retryAt, "UTC")}`,
  }),
} as const;
