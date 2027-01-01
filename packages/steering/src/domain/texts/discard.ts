import type { Loss, Reply } from "../commands/given.ts";
import { quoted } from "./parts.ts";
import { accepted, offered, refused } from "./reply.ts";

/** In the terminal, which has room for them. */
const mostShown = 50;
const mostInSentence = 10;

const unknown = "não foi possível saber";
const more = "Pode haver mais, que a Factory não conseguiu ver.";
const hasMore = ({ commits, dataMissing }: Loss): boolean => dataMissing && commits.length > 0;
/** `from`: where the run goes on from. */
const goesOnText = ({ safePoint }: Loss): string =>
  `O Trabalho continua ${safePoint ? `de ${quoted(safePoint.slice(0, 7))}` : "do começo"}.`;

/** `line`: with the code of this list. `goesOn`: the run waits for this, and then goes on. */
export function toConfirm(
  loss: Loss,
  {
    line,
    code,
    goesOn,
  }: { readonly line: string; readonly code: string; readonly goesOn: boolean },
): Reply {
  const { commits } = loss;
  const rest = commits.length - mostShown;
  const text = [
    ...(commits.length === 0
      ? [`Isto se perde: ${unknown}.`]
      : ["Isto se perde:", ...commits.slice(0, mostShown).map((commit) => `- ${commit}`)]),
    ...(rest > 0 ? [`- e mais ${rest}`] : []),
    ...(hasMore(loss) ? [more] : []),
    ...(goesOn ? [goesOnText(loss)] : []),
    `Para aceitar, repita com o código ${code}.`,
  ];
  return refused("discard-to-confirm", text.join("\n"), line);
}

export function lossText(loss: Loss): string {
  const { commits } = loss;
  const rest = commits.length - mostInSentence;
  const shown = commits.slice(0, mostInSentence).join(", ") || unknown;
  return `Perda aceita: ${shown}${rest > 0 ? ` e mais ${rest}` : ""}.${hasMore(loss) ? ` ${more}` : ""}`;
}

/** `goesOn`: the run that waited for this goes on without it. `goingOn`: what still holds the Work or, without anything, what it is at. */
export const wasDiscarded = (notice: number, loss: Loss, goesOn: boolean, goingOn: string): Reply =>
  accepted(
    [`a${notice} resolvido.`, lossText(loss), ...(goesOn ? [goesOnText(loss)] : []), goingOn].join(
      " ",
    ),
  );
export const wasDiscardedAfterEnd = (cycle: number, loss: Loss): Reply =>
  accepted(`${lossText(loss)} O Trabalho w${cycle} não guarda mais nada.`);

export const nothingAtRisk: Reply = refused(
  "ref-closed",
  "Não há progresso em risco para descartar. Nada foi descartado agora.",
);
export const stillWorking: Reply = refused(
  "discard-not-possible",
  "A atividade ainda está em curso. Espere ela parar.",
);
/** `lines`: the ones that give up what its open notices say. */
export const notOver = (cycle: number, lines: readonly string[]): Reply =>
  refused(
    "discard-not-possible",
    `O Trabalho w${cycle} ainda não terminou.${offered("Para aceitar a perda", lines) || " Nada foi descartado. Repita o comando quando ele terminar."}`,
    lines[0],
  );
/** `last`: of the newest one of the ticket. */
export const unknownWork = (cycle: number, last: number): Reply =>
  refused("unknown-ref", `w${cycle} não existe neste Ticket. O último Trabalho é w${last}.`);
