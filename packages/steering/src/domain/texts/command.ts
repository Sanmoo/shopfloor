import { type Form, forms, type Limit, type Written } from "../commands/command.ts";

// Without the quotes, zsh with `extendedglob` takes the `#` for a pattern, and refuses the line.
const lineOf = (ticket: string, form: string): string => `factory ticket '${ticket}' ${form}`;

/** A command of the team, whole and ready to be copied. `ticket`: its reference. `form`: `a1 resume`. */
export const commandLine: (ticket: string, form: Written) => string = lineOf;

/** For who does not know the Factory. */
const meanings: Record<Form, string> = {
  interrupt: "interrompe o Trabalho da Factory neste Ticket e guarda o que já foi feito",
  resume: "continua o Trabalho que foi interrompido",
  cancel: "encerra o Trabalho sem entregar. Não dá para desfazer",
  check:
    "tenta de novo, uma vez, o que a Factory deixou de tentar sozinha neste Ticket. Não faz o que um Aviso pede",
  "limit minutes <n>":
    "fixa o limite de tempo do Trabalho inteiro, em minutos: só o número, inteiro e sem ponto, como 1500. O que parou continua parado",
  "limit cost <n>":
    "fixa o limite de custo do Trabalho inteiro, em dólares: só o número, sem separador de milhar, como 1500 ou 12,50. O que parou continua parado",
  "aN resume":
    "continua depois de um Aviso, com o que ele pede já feito. No lugar de aN, ponha o número do Aviso, como a1",
  "aN resume minutes <n>":
    "fixa o limite de tempo de que o Aviso fala, em minutos, como 1500, e continua",
  "aN resume cost <n>":
    "fixa o limite de custo de que o Aviso fala, em dólares, como 1500 ou 12,50, e continua",
  "aN resume minutes <n> cost <n>":
    "fixa os dois limites, em minutos, como 1500, e em dólares, como 12,50, e continua",
  "aN limit minutes <n>":
    "fixa o limite de tempo de que o Aviso fala, em minutos, como 1500. O que parou continua parado",
  "aN limit cost <n>":
    "fixa o limite de custo de que o Aviso fala, em dólares, como 1500 ou 12,50. O que parou continua parado",
  "aN discard":
    "mostra o que a Factory não conseguiu guardar e dá o código para aceitar a perda. Nada se perde ainda",
  "aN discard <código>": "aceita perder o que foi mostrado com esse código",
  "wN discard":
    "o mesmo que aN discard, num Trabalho que já terminou. No lugar de wN, ponha o número dele, como w1",
  "wN discard <código>":
    "aceita perder o que foi mostrado com esse código, num Trabalho que já terminou",
};

/** For who wrote a line that is no command: each form of the Release, for that ticket, and what it does. */
export const formLines = (ticket: string): readonly string[] =>
  forms.map((form) => `${lineOf(ticket, form)} — ${meanings[form]}`);

/** The numbers have no separator of thousands, because a command with one is not read. */
export const outOfRangeTexts: Record<Limit["limit"], string> = {
  minutes: "O limite de tempo, em minutos, vai de 1 a 100000.",
  cost: "O limite de custo, em dólares, vai de 0,01 a 100000.",
};
