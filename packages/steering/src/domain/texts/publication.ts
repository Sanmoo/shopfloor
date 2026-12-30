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

/** What an agent wrote. */
export type AgentText = { readonly title: string; readonly text: string };
const mostOfAgentText = 4000;
const mostOfAll = 15_000;
const lengthOf = (text: string) => charactersOf(text).length;

/** The mark of an item of a list, before a fence in the same line. */
const markOfItem = /^ {0,3}(?:[-*+]|\d+[.)]) +(?=```|~~~)/;

/**
 * What closes the block of code that a text leaves open. Without it, the block takes what comes after the text.
 * shortcut: it reads lines, and lists and quotes with fences of many kinds may mislead it. A reader of Markdown, if a notice breaks.
 */
function endOfCode(text: string): string {
  /** Its first line, up to the fence. */
  let open = "";
  for (const written of text.split("\n")) {
    const line = written.replace(markOfItem, (mark) => " ".repeat(mark.length));
    if (open === "") {
      open = /^ {0,3}(?:`{3,}(?!.*`)|~{3,})/.exec(line)?.[0] ?? "";
    } else {
      const [, fence = ""] = /^ {0,3}(`{3,}|~{3,})\s*$/.exec(line) ?? [];
      if (fence.startsWith(open.trimStart())) open = "";
    }
  }
  // With the same indentation, it also closes one of an item of a list.
  return open && `\n${open}`;
}

/** The beginning of a text, in at most `most` characters, with what closes its code. */
function cutTo(most: number, text: string, count = most): string {
  const first = firstOf(text, count);
  const shown = first + endOfCode(first);
  const excess = lengthOf(shown) - most;
  return excess > 0 ? cutTo(most, text, count - excess) : shown;
}

/** The whole comment. Only the texts of the agents are cut. */
export function assembled(
  marker: Marker,
  text: string,
  agentTexts: readonly AgentText[] = [],
): string {
  const own = `${lineOf(marker)}\n${text}`;
  if (agentTexts.length === 0) return own;
  const titles = agentTexts.map(({ title }) => `**${title}**`);
  let left = mostOfAll - lengthOf([own, "---", ...titles].join("\n\n"));
  const texts = agentTexts.map(({ text: written }, index) => {
    const title = titles[index]!;
    const whole = written + endOfCode(written);
    const note = `\n\n(cortado de ${lengthOf(written)} caracteres; a íntegra está na CLI)`;
    const isWhole = lengthOf(whole) <= Math.min(mostOfAgentText, left - 2);
    const most = Math.min(mostOfAgentText, left - 2 - lengthOf(note));
    if (!isWhole && most <= 0) return title;
    const shown = `\n\n${isWhole ? whole : cutTo(most, written) + note}`;
    left -= lengthOf(shown);
    return title + shown;
  });
  return [own, "---", ...texts].join("\n\n");
}
