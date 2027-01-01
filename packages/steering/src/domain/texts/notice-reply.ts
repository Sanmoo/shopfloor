import type { Limit, Written } from "../commands/command.ts";
import type { Errand, Reply } from "../commands/given.ts";
import type { Closed } from "../ticket/notice.ts";
import { limitIn, type Limits } from "../work/due.ts";
import type { Spent } from "../work/run.ts";
import type { Block } from "./block.ts";
import { commandLine } from "./command.ts";
import { amounts, usedOf } from "./parts.ts";
import { accepted, type Change, changeText, offered, refused } from "./reply.ts";

const nameOf = (notice: number): string => `a${notice}`;

/** `open`: the notices of the ticket. */
export function unknownNotice(notice: number, open: Block["notices"]): Reply {
  const others = open.flatMap(({ number, title }) =>
    number === null ? [] : `${nameOf(number)}: ${title}`,
  );
  const list =
    others.length > 0 ? `Abertos: ${others.join("; ")}.` : "Nenhum Aviso aberto espera um comando.";
  return refused("unknown-ref", `${nameOf(notice)} não existe neste Ticket. ${list}`);
}

const ends = {
  "run-over": "aquela execução terminou",
  "work-over": "o Trabalho terminou",
  replaced: "o problema mudou",
};
/** `by`: the one that took its place, if it is open. */
export function closedNotice({ number, how }: Omit<Closed, "by">, by: number | null): Reply {
  const name = nameOf(number);
  if (how === "resolved") return refused("ref-closed", `${name} não está mais aberto.`);
  const now = by === null ? "" : ` Agora vale ${nameOf(by)}.`;
  return refused("ref-superseded", `${name} não vale mais: ${ends[how]}.${now}`);
}

/** Its run ended, and the ticket is still to say so. */
export const runIsOver = (notice: number): Reply =>
  closedNotice({ number: notice, how: "run-over" }, null);

/** What it says does not hold any more, and the ticket is still to say what does. */
export const isReplaced = (notice: number): Reply =>
  closedNotice({ number: notice, how: "replaced" }, null);

/** `acts`: the lines that it takes. */
export const notTaken = (notice: number, acts: readonly string[]): Reply =>
  refused(
    "act-not-accepted",
    `${nameOf(notice)} não aceita esse comando.${offered("Aceita", acts)}`,
    acts[0],
  );
export const notOfLimit = (notice: number, limit: Limit["limit"], acts: readonly string[]): Reply =>
  refused(
    "limit-not-applicable",
    `${nameOf(notice)} não fala de ${amounts[limit].name}.${offered("Aceita", acts)}`,
    acts[0],
  );

type Balances = {
  readonly spent: Spent;
  /** The ones that hold now. */
  readonly limits: Limits;
};
function usedText(limits: readonly Limit["limit"][], balances: Balances) {
  const used = usedOf(balances.spent);
  const shown = (limit: Limit["limit"], value: number) => amounts[limit].show(value);
  return {
    names: limits.map((limit) => amounts[limit].name).join(" e de "),
    used: limits
      .map((limit) => {
        // Only one that there is may be over.
        const most = limitIn(balances.limits, limit)!;
        return `${shown(limit, used[limit])} de ${shown(limit, most)}${amounts[limit].unit(most)}`;
      })
      .join(", e "),
    least: limits.map((limit) => shown(limit, used[limit]).replace("US$ ", "")).join(" e "),
  };
}
/** What goes on from a notice. `limits`: the ones that leave nothing, and have to be greater. */
export const resumeLine = (
  notice: number,
  limits: readonly Limit["limit"][],
  ticket: string,
): string =>
  commandLine(
    ticket,
    [`a${notice} resume`, ...limits.map((limit) => `${limit} <n>`)].join(" ") as Written,
  );
const greaterThan = (least: string, count: number): string =>
  count > 1 ? `números maiores que ${least}` : `um número maior que ${least}`;

/** `lacking`: what nothing is left of. `given`: the limits that came with the command, and were not fixed: the line has to bring them too. */
export function noBalance(
  notice: number,
  { lacking, given }: Record<"lacking" | "given", readonly Limit["limit"][]>,
  balances: Balances,
  ticket: string,
): Reply {
  const { names, used } = usedText(lacking, balances);
  const all = (["minutes", "cost"] as const).filter((limit) =>
    [...lacking, ...given].includes(limit),
  );
  const line = resumeLine(notice, all, ticket);
  const { least } = usedText(all, balances);
  return refused(
    "no-balance",
    `Falta saldo de ${names}: usou ${used}. Use \`${line}\`, com ${greaterThan(least, all.length)}.`,
    line,
  );
}
/** What is over is the limit of the whole Work, and the notice speaks only of the one of an activity. */
export function noBalanceInAll(limit: Limit["limit"], balances: Balances, ticket: string): Reply {
  const { names, used, least } = usedText([limit], balances);
  const line = commandLine(ticket, `limit ${limit} <n>`);
  return refused(
    "no-balance",
    `Falta saldo de ${names} no limite total do Trabalho: usou ${used}. Use \`${line}\`, com ${greaterThan(least, 1)}. Depois, repita o comando.`,
    line,
  );
}

/** In the list of what a command did. */
export const limitDone = (name: "limite" | "limite total", limit: Limit["limit"], change: Change) =>
  `${name} de ${amounts[limit].name} ${changeText(limit, change)}`;
export const tasksDone = {
  grantAttempt: "mais uma tentativa",
  restartQueue: "fila de modelos recomeçada",
  checkAgain: "a Factory vai verificar de novo",
  "look-again": "a consulta concluiu",
  "read-request": "o pedido guardado voltou a ser lido",
};
/** `losses`: why some of it is gone. None: all of it is here. */
export const savedText = (losses: readonly string[]): string =>
  losses.length > 0
    ? `parte do progresso se perdeu: ${losses.join(", e ")}`
    : "o progresso foi guardado";

type Did = Pick<Errand, "notice" | "hadEffect" | "done">;
/** `isOpen`: something else keeps the notice there. `goingOn`: what still holds the Work or, without anything, what it is at. */
export function wasCarriedOut(
  { notice, hadEffect, done }: Did,
  isOpen: boolean,
  goingOn: string,
): Reply {
  const name = nameOf(notice);
  const list = done.join("; ");
  if (isOpen)
    return accepted(
      `${name} continua aberto, por outra causa.${list && ` O que mudou: ${list}.`} ${goingOn}`,
    );
  return accepted(
    hadEffect
      ? `${name} resolvido${list && `: ${list}`}. ${goingOn}`
      : `${name} já tinha se resolvido quando o comando chegou. ${goingOn}`,
  );
}
/** Of a command that only changes a limit, as the whole of what it did. */
export const activityLimited = (limit: Limit["limit"], change: Change): string =>
  `O limite de ${amounts[limit].name} desta atividade foi ${changeText(limit, change)}.`;
/** `lines`: the ones that go on from there. */
export const wasOnlyLimited = ({ notice, hadEffect, done }: Did, lines: readonly string[]): Reply =>
  accepted(
    hadEffect
      ? `${done.join(" ")}${offered("Para continuar", lines)}`
      : `${nameOf(notice)} já tinha se resolvido quando o comando chegou, e o limite não mudou.`,
  );

/** Refused after something else of it was already done: that stays. */
export const afterwardsRefused = (reply: Reply, { done }: Pick<Errand, "done">): Reply =>
  done.length > 0 ? { ...reply, text: `${reply.text} O que já mudou: ${done.join("; ")}.` } : reply;

const stillOpen = (notice: number, isOpen: boolean): string =>
  isOpen ? ` ${nameOf(notice)} continua aberto.` : "";
/** `cause`: of the last try. */
export const stillAtRisk = (notice: number, isOpen: boolean, cause: string): Reply =>
  refused(
    "still-at-risk",
    `A Factory tentou guardar o progresso de novo e não conseguiu: ${cause}.${stillOpen(notice, isOpen)}`,
  );
export const stillUncertain = (notice: number, isOpen: boolean): Reply =>
  refused(
    "still-uncertain",
    `A Factory consultou de novo e ainda não sabe.${stillOpen(notice, isOpen)}`,
  );
export const stillUnreadable = (notice: number): Reply =>
  refused(
    "still-unreadable",
    `A Factory leu o registro de novo, e ele continua ilegível.${stillOpen(notice, true)}`,
  );
