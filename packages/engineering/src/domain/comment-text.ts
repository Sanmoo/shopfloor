import { showInstant } from "@factory/shared/display-time";
import { harmless, listItemOf, quoteOf } from "./agent-text.ts";
import { notChecked } from "./description.ts";
import { plain, quoted, shortOf } from "./fact.ts";
import type { Merge } from "./merge.ts";
import type { Asked } from "./publication.ts";

/** What the comment of a pull request has to say. */
export type Content = {
  /** The target of the unit. */
  readonly base: string;
  /** What Steering says of the Work, as it came. null: nothing yet. */
  readonly block: string | null;
  readonly merge: Merge | null;
  /** When the Factory last found there what somebody else wrote. null: never. */
  readonly editedAt: string | null;
  readonly show: Asked["show"];
};

/** What GitHub takes, less a margin. In bytes, as all that is measured here. */
const mostOfAll = 65_536 - 4096;
function bytesOfOne(character: string): number {
  const point = character.codePointAt(0)!;
  if (point < 0x80) return 1;
  if (point < 0x800) return 2;
  return point < 0x10000 ? 3 : 4;
}
/** In UTF-8. */
export function bytesOf(text: string): number {
  let sum = 0;
  for (const character of text) sum += bytesOfOne(character);
  return sum;
}
const ofAll = (parts: readonly string[]) => parts.reduce((sum, part) => sum + bytesOf(part), 0);

/** Without a character by halves. */
function firstBytes(text: string, count: number): string {
  let left = count;
  let end = 0;
  for (const character of text) {
    left -= bytesOfOne(character);
    if (left < 0) break;
    end += character.length;
  }
  return text.slice(0, end);
}
const shown = (instant: string) => showInstant(instant, "UTC");

function situationOf({ base, merge }: Content): string {
  if (merge === null) return "**Prontidão:** esta versão da Factory não avalia a prontidão.";
  const { outcome, landing } = merge;
  const target = quoted(base);
  // It may last: GitHub does not say the commit, or the target does not have it.
  if (outcome === null)
    return `**Integrado.** A Factory ainda não confirmou o commit em ${target}.`;
  return outcome === "integrated"
    ? `**Integrado** em ${target}, no commit \`${shortOf(landing!.commit)}\`.`
    : `**Integrado fora do destino:** em ${quoted(landing!.branch)}, e não em ${target}. Não conta como entrega.`;
}

/** Only the Factory says it. */
export const signature = "_A Factory escreveu isto em ";
/** What nobody cuts, and comes before the text of the agents, which could leave something open, and take it. */
function ownParts(marker: string, content: Content, at: string): string[] {
  const { editedAt, block } = content;
  return [
    `${marker}\n${situationOf(content)}`,
    ...(editedAt
      ? [`Uma pessoa editou este comentário, e a Factory o refez em ${shown(editedAt)}.`]
      : []),
    `${signature}${shown(at)}. O que mudou depois ainda não está aqui._`,
    ...(block ? [block] : []),
  ];
}

/** The ones that fit. Only what makes them harmless could make them longer than that. */
function alertsIn(alerts: readonly string[], most: number): string[] {
  if (alerts.length === 0) return [];
  const title = "**Alertas**\n\n";
  const omitted = (count: number) => `- … e mais ${count}, sem espaço aqui.`;
  let left = most - bytesOf(title + omitted(alerts.length));
  const items = alerts.map(listItemOf);
  const end = items.findIndex((item) => (left -= bytesOf(item) + 1) < 0);
  const fitting = end < 0 ? items : [...items.slice(0, end), omitted(items.length - end)];
  return [title + fitting.join("\n")];
}

type Text = { readonly title: string; readonly text: string };
/** It goes inside HTML. */
const titleIn = ({ title }: Text) =>
  harmless(plain(title)).replaceAll("&", "&amp;").replaceAll("<", "&lt;");
const folded = (one: Text, inside: string) =>
  `<details><summary>${titleIn(one)}</summary>\n\n${inside}\n\n</details>`;
const omitted = (one: Text) => `**${titleIn(one)}:** omitido por tamanho.`;

/** Its beginning, in at most `most`. null: nothing would fit. */
function cutTo(most: number, one: Text): string | null {
  const note = `… (cortado; ${bytesOf(one.text)} bytes no total. O texto inteiro está na Instalação.)`;
  for (let { text } = one; text !== "";) {
    const cut = folded(one, `${quoteOf(text)}\n\n${note}`);
    const size = bytesOf(cut);
    if (size <= most) return cut;
    text = firstBytes(text, Math.floor((bytesOf(text) * most) / size));
  }
  return null;
}

/** In order. The first one that does not fit is cut, and nothing of the next ones comes. `most`: with a line between one and the next. */
function textsIn(texts: readonly Text[], most: number): string[] {
  let left = most - ofAll(texts.map((one) => `${omitted(one)}\n\n`));
  let isFull = false;
  return texts.map((one) => {
    if (isFull) return omitted(one);
    const room = left + bytesOf(omitted(one));
    const whole = folded(one, quoteOf(one.text));
    if (bytesOf(whole) <= room) {
      left = room - bytesOf(whole);
      return whole;
    }
    isFull = true;
    return cutTo(room, one) ?? omitted(one);
  });
}

/** `id`: 12 of `[a-z0-9]`. `at`: when it is written, which it says. */
export function commentOf(unit: string, id: string, content: Content, at: string): string {
  const own = ownParts(`<!-- factory:status:${id} ${unit} -->`, content, at);
  const alerts = content.show
    .flatMap((each) => (each.kind === "alerts" ? each.alerts : []))
    .filter((alert) => alert.trim() !== "");
  const texts = content.show.filter((each) => each.kind === "text");
  if (alerts.length + texts.length === 0) return own.join("\n\n");
  const before = [...own, notChecked];
  const sizeOf = (parts: readonly string[]) => ofAll(parts) + 2 * parts.length;
  const reserved = ofAll(texts.map((one) => `${omitted(one)}\n\n`));
  const told = alertsIn(alerts, mostOfAll - sizeOf(before) - reserved);
  const first = [...before, ...told];
  return [...first, ...textsIn(texts, mostOfAll - sizeOf(first))].join("\n\n").toWellFormed();
}
