import type { Reply } from "../commands/given.ts";
import type { Effect } from "../ticket/effect.ts";
import type { Ticket } from "../ticket/ticket.ts";
import type { FailedStep } from "../work/work.ts";
import { savedText } from "./notice-reply.ts";
import { inOneLine, quoted } from "./parts.ts";
import { accepted, offered } from "./reply.ts";

const done = (name: string): string => `${name}: resolvido.`;
const notYet = (name: string, why: string): string => `${name}: ainda não: ${why}.`;

export function effectName({ notices }: Ticket, { id, intention }: Effect): string {
  switch (intention.type) {
    case "claim":
      return `Reivindicação de w${intention.cycle}`;
    case "notice": {
      const number = notices.open.find((notice) => notice.id === id)?.number;
      return number ? `Comentário do Aviso a${number}` : "Comentário de um Aviso";
    }
    case "left-at-risk":
      return `Aviso do que w${intention.cycle} deixou por guardar`;
    case "cancellation":
      return `Comentário de cancelamento de w${intention.cycle}`;
    case "admission-label":
      return `Retirada da label ${quoted(intention.label)}`;
    case "close":
      return "Fechamento do Ticket";
  }
}
/** Nothing of it is due any more. */
export const effectDone = done;
export const effectDropped = (name: string): string =>
  `${name}: não vale mais. O Ticket saiu da fonte da Factory.`;
/** `refusal`: what GitHub said. `isRecent`: it may have left some minutes ago, and GitHub may still be about to show it. */
export function effectNotYet(
  name: string,
  { refusal, isRecent }: { readonly refusal: string | null; readonly isRecent: boolean },
): string {
  if (refusal !== null)
    return notYet(name, `o GitHub recusou: ${inOneLine(refusal).replace(/\.$/, "")}`);
  const line = notYet(name, "o GitHub não o confirmou");
  return isRecent
    ? `${line} Ele pode ter saído há pouco: repita o comando daqui a 10 minutos.`
    : line;
}

const stepNames: Record<FailedStep["step"], string> = {
  slot: "Pedir a Vaga",
  "register-unit": "Registrar o Trabalho",
  "read-change": "Ler a Mudança",
  "start-run": "Iniciar a execução",
  integration: "Ler o PR",
};
export const stepAgain = (step: FailedStep["step"], cycle: number): string =>
  `${stepNames[step]}, de w${cycle}: a Factory vai tentar de novo.`;

/** What GitHub says now of one that a canceled Work left, and nobody merged as far as it is known. */
const pullRequests = {
  open: "aberto",
  closed: "fechado sem merge",
  undetermined: "ainda não: foi integrado, e a Factory não sabe em que branch",
  inconclusive: "ainda não: o GitHub não respondeu",
};
export type LeftPullRequest = keyof typeof pullRequests;
const pullRequestName = (number: number, cycle: number) => `PR #${number}, de w${cycle}`;
export const leftLine = (number: number, cycle: number, is: LeftPullRequest): string =>
  `${pullRequestName(number, cycle)}: ${pullRequests[is]}.`;
/** `branch`: where it went, or null when it is where it had to go. */
export const mergedLine = (number: number, cycle: number, branch: string | null): string =>
  `${pullRequestName(number, cycle)}: ${
    branch === null
      ? `integrado, e w${cycle} conta como entregue`
      : `integrado em ${quoted(branch)}. Não conta como entrega`
  }.`;

const publications = {
  branch: "Publicação da branch",
  "pull-request": "Publicação do PR",
  comment: "Comentário do PR",
  integration: "Integração do PR",
};
type Publication = keyof typeof publications;
const publicationName = (type: Publication, cycle: number): string =>
  `${publications[type]} de w${cycle}`;
/** A comment that was refused is written later, and may be refused again. */
export const publicationDone = (type: Publication, cycle: number): string =>
  type === "comment"
    ? `${publicationName(type, cycle)}: a Factory voltou a tentar.`
    : done(publicationName(type, cycle));
export const publicationNotYet = (type: Publication, cycle: number): string =>
  notYet(
    publicationName(type, cycle),
    type === "comment"
      ? "a Factory tentou de novo e não conseguiu"
      : "a Factory consultou de novo e ainda não sabe",
  );

const leftName = (cycle: number): string => `O que w${cycle} deixou por guardar`;
/** `losses`: why some of it is gone. None: all of it is here. */
export const leftSaved = (cycle: number, losses: readonly string[]): string =>
  `${leftName(cycle)}: ${savedText(losses)}.`;
/** `cause`: of the last try. `lines`: the ones that give it up. */
export const leftNotYet = (cycle: number, cause: string, lines: readonly string[]): string =>
  `${notYet(leftName(cycle), cause)}${offered("Para aceitar a perda", lines)}`;

export const notRead = (cycle: number): string =>
  notYet(`Registros de w${cycle}`, "a Factory não consegue lê-los");

export const quotaAgain = "A cota do modelo tinha acabado: a Factory vai tentar agora.";

export const nothingStopped: Reply = accepted("Nada parado neste Ticket.");
const nothingToTry = "Nada para tentar de novo neste Ticket.";
const inStop =
  "A Instalação está parando: até a partida, a Factory só tenta guardar o que ficou de uma execução que já acabou. Para o resto, repita o comando depois.";
/** `holds`: what keeps the Work from going on, and another command solves. null: nothing. */
export function checked(
  lines: readonly string[],
  { isInStop, holds }: { readonly isInStop: boolean; readonly holds: string | null },
): Reply {
  const rest = [...(holds ? [holds] : []), ...(isInStop ? [inStop] : [])];
  if (lines.length + rest.length === 0) return nothingStopped;
  const all = lines.length + Number(isInStop) > 0 ? lines : [nothingToTry];
  return accepted([...all, ...rest].join("\n"));
}
