const mostInList = 10;
const mostOfThirdParty = 1500;

/** The ones of Unicode: a cut in the middle of one would leave a broken one. */
export const charactersOf = (text: string): string[] => Array.from(text);
export const firstOf = (text: string, count: number): string =>
  charactersOf(text).slice(0, count).join("");

export const inOneLine = (text: string): string => text.replace(/[\p{Cc}\p{Zl}\p{Zp}]+/gu, " ");

/** A name that comes from outside, inside a sentence: it neither ends the code around it nor starts another line. */
export const quoted = (name: string): string =>
  `\`${firstOf(inOneLine(name.replaceAll("`", "")), 200)}\``;

/** As the team finds it. Who made it wrote the subject, which may say nothing. */
export const commitShown = ({
  commit,
  subject,
}: {
  readonly commit: string;
  readonly subject: string;
}): string =>
  [commit.slice(0, 7), subject]
    .map(quoted)
    .filter((each) => /[^`\s]/.test(each))
    .join(" ");

export function listed(items: readonly string[]): string {
  const rest = items.length - mostInList;
  const shown = items.slice(0, mostInList).join(", ");
  return rest > 0 ? `${shown} e mais ${rest}; veja na CLI` : shown;
}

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

/** What a limit is of, and how the team reads it: whole minutes, or dollars of micro dollars. */
export const amounts = {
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

/** In micro dollars. */
export const cent = 10_000;
/** Rounded up: with one more than this, there is enough to go on. */
export const usedOf = ({
  seconds,
  costMicroUsd,
}: {
  readonly seconds: number;
  readonly costMicroUsd: number;
}) => ({
  minutes: Math.ceil(seconds / 60),
  cost: Math.ceil(costMicroUsd / cent) * cent,
});
