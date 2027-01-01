import { showInstant } from "@factory/shared/display-time";
import { people } from "./notice.ts";
import { charactersOf } from "./parts.ts";

/** What Engineering takes, in UTF-8. */
const mostBytes = 4000;
const mostNotices = 5;
const bytesOf = (text: string): number =>
  charactersOf(text).reduce((sum, character) => {
    if (character.length === 2) return sum + 4;
    return sum + (character < "\u0080" ? 1 : character < "\u0800" ? 2 : 3);
  }, 0);

export type Block = {
  /** The reference of the ticket. */
  readonly ticket: string;
  /** 1, of `w1`. */
  readonly cycle: number;
  readonly state: { readonly text: string; readonly since: string };
  /** The open ones, the oldest first. */
  readonly notices: readonly {
    /** 1, of `a1`. */
    readonly number: number | null;
    /** Where its comment is. null: nobody confirmed yet that it is there. */
    readonly url: string | null;
    readonly title: string;
    readonly who: keyof typeof people;
    /** The whole lines that it accepts. */
    readonly acts: readonly string[];
  }[];
};

/** `most`: how many commands, from the first one. */
function linesOf(notices: Block["notices"], most: number): string[] {
  let left = most;
  return notices.slice(0, mostNotices).flatMap(({ number, url, title, who, acts }) => {
    const name = number === null ? "Aviso" : `a${number}`;
    const shown = acts.slice(0, Math.max(0, left));
    left -= acts.length;
    const note = shown.length < acts.length ? " (comandos no Aviso)" : "";
    return [
      `- ${url === null ? name : `[${name}](${url})`}: ${title}. Quem resolve: ${people[who]}.${note}`,
      ...shown.map((act) => `  \`${act}\``),
    ];
  });
}

/**
 * What the comment of the pull request says of the Work. Anybody may read it: nothing of the ticket, of an agent or of a command is there, nor how much was
 * spent.
 */
export function blockText({ ticket, cycle, state, notices }: Block): string {
  const head = `**Trabalho w${cycle}** do Ticket ${ticket} (pedido R1)\n\n**Estado:** ${state.text} (desde ${showInstant(state.since, "UTC")})`;
  const others = notices.length - mostNotices;
  const rest = others > 0 ? [`- e mais ${others}; veja na CLI`] : [];
  for (let most = notices.flatMap(({ acts }) => acts).length; most >= 0; most -= 1) {
    const list = [...linesOf(notices, most), ...rest];
    const text = [head, ...(list.length > 0 ? [list.join("\n")] : [])].join("\n\n");
    // Only a marker of the Factory begins so, and a name may have anything.
    const whole = text.replaceAll("<!--", "<\u200B!--");
    if (bytesOf(whole) <= mostBytes) return whole;
  }
  return head;
}
