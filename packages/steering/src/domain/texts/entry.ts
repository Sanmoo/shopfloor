import { showInstant } from "@factory/shared/display-time";
import type { Fact, ForeignPullRequest } from "../ticket/observation.ts";
import { quoted } from "./parts.ts";

/** Why a ticket may not enter, with what the team does about it. */
export type Reason = Fact & { readonly howToRetry: string };

const alone = "A Factory confere de novo sozinha. Não mexa na label.";
const another = "Abra outro Ticket.";

export const refusals = {
  alreadyDelivered: (pullRequestUrl: string): Reason => ({
    code: "already-delivered",
    text: `Este Ticket já foi entregue pelo PR ${pullRequestUrl}. Para uma demanda nova, abra outro Ticket.`,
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
  readingFailed: (retryAt: string): Fact => ({
    code: "reading-failed",
    text: `a leitura do Ticket falhou; nova tentativa em ${showInstant(retryAt, "UTC")}`,
  }),
} as const;
