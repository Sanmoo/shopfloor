import { expect, test } from "vitest";
import {
  type Act,
  type Form,
  forms,
  type Limit,
  readCommand,
} from "../../src/domain/commands/command.ts";
import { commandLine, formLines, outOfRangeTexts } from "../../src/domain/texts/command.ts";

const ticket = "acme/app#41";
const start = `factory ticket '${ticket}' `;
const minutes = (value: number): Limit => ({ limit: "minutes", value });
const cost = (value: number): Limit => ({ limit: "cost", value });

/** The line that the Factory writes, and the act of it with 90 in place of each `<n>`. */
const written = {
  interrupt: [commandLine(ticket, "interrupt"), { type: "interrupt" }],
  resume: [commandLine(ticket, "resume"), { type: "resume" }],
  cancel: [commandLine(ticket, "cancel"), { type: "cancel" }],
  check: [commandLine(ticket, "check"), { type: "check" }],
  "limit minutes <n>": [
    commandLine(ticket, "limit minutes <n>"),
    { type: "limit", limit: minutes(90) },
  ],
  "limit cost <n>": [
    commandLine(ticket, "limit cost <n>"),
    { type: "limit", limit: cost(90_000_000) },
  ],
  "aN resume": [commandLine(ticket, "a1 resume"), { type: "resume-notice", notice: 1, limits: [] }],
  "aN resume minutes <n>": [
    commandLine(ticket, "a2 resume minutes <n>"),
    { type: "resume-notice", notice: 2, limits: [minutes(90)] },
  ],
  "aN resume cost <n>": [
    commandLine(ticket, "a3 resume cost <n>"),
    { type: "resume-notice", notice: 3, limits: [cost(90_000_000)] },
  ],
  "aN resume minutes <n> cost <n>": [
    commandLine(ticket, "a4 resume minutes <n> cost <n>"),
    { type: "resume-notice", notice: 4, limits: [minutes(90), cost(90_000_000)] },
  ],
  "aN limit minutes <n>": [
    commandLine(ticket, "a5 limit minutes <n>"),
    { type: "limit-notice", notice: 5, limit: minutes(90) },
  ],
  "aN limit cost <n>": [
    commandLine(ticket, "a6 limit cost <n>"),
    { type: "limit-notice", notice: 6, limit: cost(90_000_000) },
  ],
  "aN discard": [
    commandLine(ticket, "a7 discard"),
    { type: "discard-notice", notice: 7, code: null },
  ],
  "aN discard <código>": [
    commandLine(ticket, "a8 discard 7f3a9c"),
    { type: "discard-notice", notice: 8, code: "7f3a9c" },
  ],
  "wN discard": [commandLine(ticket, "w9 discard"), { type: "discard-work", cycle: 9, code: null }],
  "wN discard <código>": [
    commandLine(ticket, "w10 discard 012345"),
    { type: "discard-work", cycle: 10, code: "012345" },
  ],
} satisfies Record<Form, readonly [line: string, Act]>;

test("every line that the Factory writes is read back as the same command", () => {
  expect(Object.keys(written)).toEqual(forms);
  for (const [line, act] of Object.values(written)) {
    expect(line.startsWith(start)).toBe(true);
    const text = line.slice(start.length).replaceAll("<n>", "90");
    expect(readCommand(text)).toEqual({ kind: "read", act });
  }
});

test.for<[text: string, Act]>([
  ["limit minutes 1", { type: "limit", limit: minutes(1) }],
  ["limit minutes 100000", { type: "limit", limit: minutes(100_000) }],
  ["limit cost 0,01", { type: "limit", limit: cost(10_000) }],
  ["limit cost 2.01", { type: "limit", limit: cost(2_010_000) }],
  ["limit cost 12,5", { type: "limit", limit: cost(12_500_000) }],
  ["limit cost 100000.00", { type: "limit", limit: cost(100_000_000_000) }],
  [
    "a1 resume cost 1,10 minutes 60",
    { type: "resume-notice", notice: 1, limits: [minutes(60), cost(1_100_000)] },
  ],
  ["a999999999 resume", { type: "resume-notice", notice: 999_999_999, limits: [] }],
  ["w999999999 discard", { type: "discard-work", cycle: 999_999_999, code: null }],
  [
    " \t\r\nA1 \t Resume\r\nMINUTES\n\n60 \n",
    { type: "resume-notice", notice: 1, limits: [minutes(60)] },
  ],
  ["W1 Discard 7F3A9C", { type: "discard-work", cycle: 1, code: "7f3a9c" }],
])("%j is a command", ([text, act]) => {
  expect(readCommand(text)).toEqual({ kind: "read", act });
});

test.for([
  "",
  " ",
  // More text, less text, and the words in another order.
  "cancel por favor",
  "por favor cancel",
  "cancel.",
  "cancel cancel",
  "cancelar",
  "limit",
  "limit 60",
  "limit minutes",
  "limit minutes 60 cost 5",
  "limit cost 5 minutes 60",
  "a1",
  "a1 minutes 60",
  "resume a1",
  "a1 a2 resume",
  "a1 resume minutes",
  "a1 resume minutes 60 minutes 60",
  "a1 resume cost 5 minutes 60 cost 5",
  "a1 limit minutes 60 cost 5",
  "a1resume",
  // An act without its reference, with one that it does not have, or with the one of another.
  "discard",
  "discard 7f3a9c",
  "resume minutes 60",
  "a1 cancel",
  "a1 interrupt",
  "w1 cancel",
  "w1 resume",
  "w1 limit minutes 60",
  // References.
  "a0 resume",
  "a01 resume",
  "a1234567890 resume",
  "a resume",
  "1 resume",
  "a-1 resume",
  "a1,2 resume",
  "aN resume",
  "w0 discard",
  "w01 discard",
  "w1234567890 discard",
  "wN discard",
  // Values.
  "limit minutes <n>",
  "limit cost <n>",
  "limit minutes 60min",
  "limit minutes 1,5",
  "limit minutes 1.0",
  "limit minutes -1",
  "limit minutes +1",
  "limit minutes 1e3",
  "limit minutes 100 000",
  "limit minutes ٦٠",
  "limit cost US$15",
  "limit cost 15 usd",
  "limit cost 1,234",
  "limit cost 1:50",
  "limit cost 1.000,50",
  "limit cost ,5",
  "limit cost 5,",
  "a1 discard 7f3a9",
  "a1 discard 7f3a9c0",
  "a1 discard 7f3a9g",
  "a1 discard <código>",
  // Words that this Release does not have, and the ones that every object has.
  "help",
  "pause",
  "a1 reply 60",
  "constructor",
  // A whole line, also of another ticket.
  "factory ticket 'acme/app#42' cancel",
  "/factory cancel",
])("%j is no command", (text) => {
  expect(readCommand(text)).toEqual({ kind: "malformed" });
});

test.for([
  ["limit minutes 0", "minutes", "limit minutes <n>"],
  ["limit minutes 100001", "minutes", "limit minutes <n>"],
  [`limit minutes ${"9".repeat(400)}`, "minutes", "limit minutes <n>"],
  ["limit cost 0", "cost", "limit cost <n>"],
  ["a2 limit cost 0,00", "cost", "a2 limit cost <n>"],
  ["limit cost 100000,01", "cost", "limit cost <n>"],
  ["A12 resume cost 100000.01 minutes 60", "cost", "a12 resume minutes <n> cost <n>"],
  ["a1 resume cost 0 minutes 0", "minutes", "a1 resume minutes <n> cost <n>"],
] as const)("%j has a value out of its range", ([text, limit, form]) => {
  expect(readCommand(text)).toEqual({ kind: "out-of-range", limit, form });
});

test("the range comes out in the text", () => {
  expect(outOfRangeTexts).toEqual({
    minutes: "O limite de tempo, em minutos, vai de 1 a 100000.",
    cost: "O limite de custo, em dólares, vai de 0,01 a 100000.",
  });
});

test("who wrote no command gets each form, with what it does", () => {
  const lines = formLines(ticket);
  expect(lines.join("\n")).toBe(`\
factory ticket 'acme/app#41' interrupt — interrompe o Trabalho da Factory neste Ticket e guarda o que já foi feito
factory ticket 'acme/app#41' resume — continua o Trabalho que foi interrompido
factory ticket 'acme/app#41' cancel — encerra o Trabalho sem entregar. Não dá para desfazer
factory ticket 'acme/app#41' check — tenta de novo, uma vez, o que a Factory deixou de tentar sozinha neste Ticket. Não faz o que um Aviso pede
factory ticket 'acme/app#41' limit minutes <n> — fixa o limite de tempo do Trabalho inteiro, em minutos: só o número, inteiro e sem ponto, como 1500. O que parou continua parado
factory ticket 'acme/app#41' limit cost <n> — fixa o limite de custo do Trabalho inteiro, em dólares: só o número, sem separador de milhar, como 1500 ou 12,50. O que parou continua parado
factory ticket 'acme/app#41' aN resume — continua depois de um Aviso, com o que ele pede já feito. No lugar de aN, ponha o número do Aviso, como a1
factory ticket 'acme/app#41' aN resume minutes <n> — fixa o limite de tempo de que o Aviso fala, em minutos, como 1500, e continua
factory ticket 'acme/app#41' aN resume cost <n> — fixa o limite de custo de que o Aviso fala, em dólares, como 1500 ou 12,50, e continua
factory ticket 'acme/app#41' aN resume minutes <n> cost <n> — fixa os dois limites, em minutos, como 1500, e em dólares, como 12,50, e continua
factory ticket 'acme/app#41' aN limit minutes <n> — fixa o limite de tempo de que o Aviso fala, em minutos, como 1500. O que parou continua parado
factory ticket 'acme/app#41' aN limit cost <n> — fixa o limite de custo de que o Aviso fala, em dólares, como 1500 ou 12,50. O que parou continua parado
factory ticket 'acme/app#41' aN discard — mostra o que a Factory não conseguiu guardar e dá o código para aceitar a perda. Nada se perde ainda
factory ticket 'acme/app#41' aN discard <código> — aceita perder o que foi mostrado com esse código
factory ticket 'acme/app#41' wN discard — o mesmo que aN discard, num Trabalho que já terminou. No lugar de wN, ponha o número dele, como w1
factory ticket 'acme/app#41' wN discard <código> — aceita perder o que foi mostrado com esse código, num Trabalho que já terminou`);
  // Filled in and copied with its explanation: the shell finds nothing to act on, and it asks for nothing.
  for (const line of lines) {
    const text = line
      .slice(start.length)
      .replace(/(?<=^[aw])N/, "1")
      .replace(/(minutes|cost) <n>/g, "$1 90")
      .replace("discard <código>", "discard 7f3a9c");
    expect(text).toMatch(/^[\p{L}\d ,.:—]+$/u);
    expect(readCommand(text)).toEqual({ kind: "malformed" });
  }
});
