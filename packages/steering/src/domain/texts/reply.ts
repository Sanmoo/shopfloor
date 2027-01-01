import type { Limit, Written } from "../commands/command.ts";
import type { Reply } from "../commands/given.ts";
import type { Work } from "../work/work.ts";
import { commandLine, outOfRangeTexts } from "./command.ts";
import { quoted } from "./parts.ts";
import { restrictionTexts } from "./status.ts";

const accepted = (text: string): Reply => ({ kind: "accepted", text });
const refused = (code: string, text: string, next: string | null = null): Reply => ({
  kind: "refused",
  code,
  text,
  next,
});

/** `cycle`: 1, of `w1`. `ticket`: its reference. */
export const wasInterrupted = (cycle: number, ticket: string): Reply =>
  accepted(
    `O Trabalho w${cycle} foi interrompido. Para continuar: \`${commandLine(ticket, "resume")}\`.`,
  );

/** Whatever else holds the Work still does. Without anything, it may also have nothing left to begin. `state`: what it is at. */
export function wasResumed(
  { cycle, restrictions }: Pick<Work, "cycle" | "restrictions">,
  state: string,
): Reply {
  const others = restrictions.map(({ code }) => restrictionTexts[code]).join("; ");
  const now = others ? `Ainda impede o Trabalho: ${others}.` : `Estado: ${state}.`;
  return accepted(`A interrupção do Trabalho w${cycle} acabou. ${now}`);
}

const amounts = {
  minutes: {
    name: "tempo",
    show: (value: number) => String(value),
    unit: (value: number) => (value === 1 ? " minuto" : " minutos"),
  },
  cost: {
    name: "custo",
    show: (value: number) => `US$ ${(value / 1_000_000).toFixed(2).replace(".", ",")}`,
    unit: () => "",
  },
};
/** In whole minutes, or in micro dollars. */
export function wasLimited(
  cycle: number,
  limit: Limit["limit"],
  [before, after]: readonly [number, number],
): Reply {
  const { name, show, unit } = amounts[limit];
  return accepted(
    `O limite total de ${name} do Trabalho w${cycle} foi de ${show(before)} para ${show(after)}${unit(after)}.`,
  );
}

export const wasCanceled = (cycle: number): Reply =>
  accepted(`O Trabalho w${cycle} foi cancelado.`);

/** `pullRequest`: its number. Somebody merged it before the cancellation ended. */
export const wasDelivered = (cycle: number, pullRequest: number): Reply =>
  accepted(`O PR #${pullRequest} foi integrado, e o Trabalho w${cycle} conta como entregue.`);

export const noWork: Reply = refused("no-work", "Este Ticket não tem Trabalho.");

export const alreadyDelivered = (cycle: number): Reply =>
  refused(
    "work-ended",
    `O Trabalho w${cycle} já foi entregue. Para uma demanda nova, abra outro Ticket.`,
  );

/** What to do first depends on what was left of it, and only the comment says it. `hasComment`: false while it is not in the ticket. */
export const alreadyCanceled = (cycle: number, hasComment: boolean): Reply =>
  refused(
    "work-ended",
    `O Trabalho w${cycle} já terminou, cancelado.${hasComment ? " O comentário de cancelamento, no Ticket, diz como recomeçar." : ""}`,
  );

export const alreadyCanceling = (cycle: number): Reply =>
  refused("already-canceling", `O Trabalho w${cycle} já está sendo cancelado.`);

export const alreadyInterrupted = (cycle: number): Reply =>
  refused("already-interrupted", `O Trabalho w${cycle} já está interrompido.`);

export const notInterrupted = (cycle: number): Reply =>
  refused("not-interrupted", `O Trabalho w${cycle} não está interrompido.`);

/** `form`: what the team wrote, with `<n>` in place of each value. */
export const outOfRange = (ticket: string, limit: Limit["limit"], form: Written): Reply =>
  refused("value-out-of-range", outOfRangeTexts[limit], commandLine(ticket, form));

/** What a command that has no result yet waits for. */
const waits = {
  activity: "a Factory ainda espera a atividade parar",
  github: "a Factory ainda espera o GitHub",
  controller: "a Factory ainda espera o Controlador ser iniciado",
  defect: "um defeito da Factory impediu o comando, e ela vai tentar de novo",
};
export type Wait = keyof typeof waits;

/** `command`: as the team wrote it. */
export const pendingText = (command: string, wait: Wait): string =>
  `${quoted(command)}: ${waits[wait]}. O resultado aparece na consulta deste Ticket.`;
