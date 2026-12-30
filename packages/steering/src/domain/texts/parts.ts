const mostInList = 10;
const mostOfThirdParty = 1500;

/** The ones of Unicode: a cut in the middle of one would leave a broken one. */
export const charactersOf = (text: string): string[] => Array.from(text);
export const firstOf = (text: string, count: number): string =>
  charactersOf(text).slice(0, count).join("");

/** A name that comes from outside, inside a sentence: it neither ends the code around it nor starts another line. */
export const quoted = (name: string): string =>
  `\`${firstOf(name.replaceAll("`", "").replace(/[\p{Cc}\p{Zl}\p{Zp}]+/gu, " "), 200)}\``;

export function listed(items: readonly string[]): string {
  const rest = items.length - mostInList;
  const shown = items.slice(0, mostInList).join(", ");
  return rest > 0 ? `${shown} e mais ${rest}; veja na CLI` : shown;
}

/** A command of the team, whole and ready to be copied. `ticket`: its reference. `form`: `a1 resume`. */
export const commandLine = (ticket: string, form: string): string =>
  `factory ticket ${ticket} ${form}`;

/** What a program or a service of others wrote. Nothing in it is read as Markdown. */
export function thirdParty(text: string): string {
  const characters = charactersOf(text.replace(/[^\P{Cc}\n\t]/gu, ""));
  const shown = characters.slice(-mostOfThirdParty).join("");
  const runs = (shown.match(/`+/g) ?? []).map(({ length }) => length);
  const fence = "`".repeat(Math.max(2, ...runs) + 1);
  const isCut = characters.length > mostOfThirdParty;
  const note = isCut ? "\n(só o final; a íntegra está na CLI)" : "";
  return `${fence}\n${shown}\n${fence}${note}`;
}
