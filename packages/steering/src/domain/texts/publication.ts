import { type AgentText, quoteOf, titleOf } from "./agent.ts";
import { charactersOf, firstOf } from "./parts.ts";

/** What the first line of a publication says of it. `number`: `w1` or `a1`. */
export type Marker = {
  readonly type: string;
  readonly id: string;
  readonly number: string | null;
  readonly unit: string | null;
};

export const markerStart = "<!-- factory:";
const form = /^<!-- factory:([a-z-]+):([a-z0-9]{12})(?: ([aw]\d+))?(?: (.+))? -->$/;

const lineOf = ({ type, id, number, unit }: Marker): string =>
  `${markerStart}${[`${type}:${id}`, number, unit].filter((part) => part !== null).join(" ")} -->`;

/** null: it is of no form that this Release writes. */
export function markerIn(body: string): Marker | null {
  const [, type, id, number = null, unit = null] = form.exec(body.split(/\r?\n/, 1)[0]!) ?? [];
  return type && id ? { type, id, number, unit } : null;
}

/** In characters, without what makes them harmless. */
const mostOfAgentText = 4000;
const mostOfAll = 15_000;
const lengthOf = (text: string) => charactersOf(text).length;
/** Who reads it takes what comes before for what the Factory knows. */
const notChecked =
  "_Daqui em diante, quem escreve é o agente. A Factory não conferiu o que ele diz._";

/** The whole comment. Only the texts of the agents are cut. */
export function assembled(
  marker: Marker,
  text: string,
  agentTexts: readonly AgentText[] = [],
): string {
  const own = `${lineOf(marker)}\n${text}`;
  if (agentTexts.length === 0) return own;
  let left = mostOfAll - lengthOf(own);
  const texts = agentTexts.map((one) => {
    const shown = firstOf(one.text, Math.min(mostOfAgentText, Math.max(0, left)));
    left -= lengthOf(shown);
    const note = `(cortado de ${lengthOf(one.text)} caracteres; a íntegra está na CLI)`;
    return [
      titleOf(one),
      ...(shown ? [quoteOf(shown)] : []),
      ...(shown === one.text ? [] : [note]),
    ].join("\n\n");
  });
  return [own, "---", notChecked, ...texts].join("\n\n").toWellFormed();
}
