import { inOneLine } from "./parts.ts";

/** Nobody sees it, and it is enough for GitHub to find there neither somebody to call nor HTML. */
const invisible = "\u200B";
/** `@` as it is written, or as HTML; what begins a tag or a comment of HTML; and a footnote, which GitHub shows after everything else, out of its quote. */
const live = /[@<]|\[(?=\^)|&(?:#0*64|#x0*40|commat);/gi;
/** What makes the text after it be read from right to left, also when it is of somebody else. */
const direction = /[\u202A-\u202E\u2066-\u2069]/g;

/**
 * What somebody else wrote: it looks the same, and it notifies nobody and hides nothing. Also in code: whether something is code is what another
 * reader of Markdown may see in another way.
 */
export const harmless = (text: string): string =>
  text
    .replace(direction, "")
    .replaceAll(/\r\n?/g, "\n")
    .replaceAll(live, (found) => found + invisible);

/** In a quote, nothing that the text leaves open gets out of there: Markdown closes its own blocks at the end of it. */
export const quoteOf = (text: string): string => `> ${harmless(text).replaceAll("\n", "\n> ")}`;

/** With more hyphens after its own, the line would be a rule, and no item. */
const itemOf = (text: string): string =>
  `- ${text
    .trim()
    .replace(/^-/, `${invisible}-`)
    .replaceAll(/\r\n?|\n/g, "\n  ")}`;

/** A text of an agent, or several, with what they are about. */
export type AgentText = { readonly title: string; readonly text: string };
export const alertsOf = (alerts: readonly string[]): AgentText => ({
  title: "Alertas",
  text: alerts.map(itemOf).join("\n"),
});
export const titleOf = ({ title }: AgentText): string => `**${harmless(inOneLine(title))}**`;
