import type { WorkSpent } from "@factory/steering/api/work-situation";

const aCent = 10_000;

export const money = (microUsd: number) =>
  microUsd > 0 && microUsd < aCent
    ? "menos de US$ 0,01"
    : `US$ ${(microUsd / 1_000_000).toFixed(2).replace(".", ",")}`;

/** What was spent goes up, as in the notices: otherwise, a limit that passed would look as if it did not. */
const minutesUp = (seconds: number) => Math.ceil(seconds / 60);
/** The same. Less than one has words of its own. */
const centsUp = (microUsd: number) =>
  microUsd < aCent ? microUsd : Math.ceil(microUsd / aCent) * aCent;

/** null: none. Some messages may have cost more than what is known. */
export const moneySpent = ({ costMicroUsd, unknownMessages }: WorkSpent) =>
  [
    ...(costMicroUsd > 0 ? [money(centsUp(costMicroUsd))] : []),
    ...(unknownMessages > 0
      ? [
          `${unknownMessages} ${unknownMessages === 1 ? "mensagem" : "mensagens"} sem custo informado`,
        ]
      : []),
  ].join(" + ") || null;

/** null: none. */
export const timeSpent = (seconds: number) => {
  if (seconds < 60) return seconds > 0 ? "menos de 1 min" : null;
  const minutes = minutesUp(seconds);
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return [...(hours > 0 ? [`${hours} h`] : []), ...(rest > 0 ? [`${rest} min`] : [])].join(" ");
};

/** Only in minutes, as the commands ask for them. null: none. */
export const minutesSpent = (seconds: number) =>
  seconds >= 60 ? `${minutesUp(seconds)} min` : timeSpent(seconds);

/** In one cell. */
export const spentOn = (spent: WorkSpent) =>
  [timeSpent(spent.seconds), moneySpent(spent)].filter((part) => part !== null).join(", ") ||
  "nenhum";
