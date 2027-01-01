import type { Limit, Written } from "../commands/command.ts";
import type { Reply } from "../commands/given.ts";
import type { Work } from "../work/work.ts";
import type { Block } from "./block.ts";
import { commandLine, outOfRangeTexts } from "./command.ts";
import { amounts, quoted } from "./parts.ts";
import { restrictionTexts } from "./status.ts";

export const accepted = (text: string): Reply => ({ kind: "accepted", text });
export const refused = (code: string, text: string, next: string | null = null): Reply => ({
  kind: "refused",
  code,
  text,
  next,
});
const code = (line: string): string => `\`${line}\``;
/** Lines that somebody may give as they are. Without any, nothing. */
export const offered = (before: string, lines: readonly string[]): string =>
  lines.length > 0 ? ` ${before}: ${lines.map(code).join(" ou ")}.` : "";

/** `cycle`: 1, of `w1`. `ticket`: its reference. */
export const wasInterrupted = (cycle: number, ticket: string): Reply =>
  accepted(
    `O Trabalho w${cycle} foi interrompido.${offered("Para continuar", [commandLine(ticket, "resume")])}`,
  );

/** `notices`: the ones that are open. `state`: what the Work is at, if nothing holds it. */
export function goingOnText(
  restrictions: Work["restrictions"],
  notices: Block["notices"],
  { ticket, state }: { readonly ticket: string; readonly state: string },
): string {
  const holds = {
    ...restrictionTexts,
    interrupted: `ele está interrompido (${code(commandLine(ticket, "resume"))})`,
  };
  const others = [
    ...restrictions.map((restriction) => holds[restriction.code]),
    ...notices.map(({ number, title }) => (number === null ? title : `a${number}: ${title}`)),
  ].join("; ");
  return others ? `Ainda impede o Trabalho: ${others}.` : `Estado: ${state}.`;
}

/** `goingOn`: what still holds it or, without anything, what it is at. */
export const wasResumed = (cycle: number, goingOn: string): Reply =>
  accepted(`A interrupção do Trabalho w${cycle} acabou. ${goingOn}`);

/** In whole minutes, or in micro dollars. */
export type Change = readonly [before: number, after: number];
export function changeText(limit: Limit["limit"], [before, after]: Change): string {
  const { show, unit } = amounts[limit];
  return `de ${show(before)} para ${show(after)}${unit(after)}`;
}
/** `lines`: the ones that go on from a notice about that limit, if there is one. */
export const wasLimited = (
  cycle: number,
  limit: Limit["limit"],
  change: Change,
  lines: readonly string[] = [],
): Reply =>
  accepted(
    `O limite total de ${amounts[limit].name} do Trabalho w${cycle} foi ${changeText(limit, change)}.${offered("Para continuar", lines)}`,
  );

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

/** `lines`: the ones that go on from what the open notices say. */
export const notInterrupted = (cycle: number, lines: readonly string[] = []): Reply =>
  refused(
    "not-interrupted",
    `O Trabalho w${cycle} não está interrompido.${offered("Para seguir depois de um Aviso", lines)}`,
    lines[0],
  );

/** `form`: what the team wrote, with `<n>` in place of each value. */
export const outOfRange = (ticket: string, limit: Limit["limit"], form: Written): Reply =>
  refused("value-out-of-range", outOfRangeTexts[limit], commandLine(ticket, form));

/** What a command that has no result yet waits for. `others`: for who has to carry it out. */
const waits = {
  activity: "a Factory ainda espera a atividade parar",
  saving: "a Factory ainda tenta guardar o progresso",
  others: "a Factory ainda não terminou de cumprir o comando",
  github: "a Factory ainda espera o GitHub",
  controller: "a Factory ainda espera o Controlador ser iniciado",
  defect: "um defeito da Factory impediu o comando, e ela vai tentar de novo",
};
export type Wait = keyof typeof waits;

/** `command`: as the team wrote it. */
export const pendingText = (command: string, wait: Wait): string =>
  `${quoted(command)}: ${waits[wait]}. O resultado aparece na consulta deste Ticket.`;
