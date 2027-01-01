import type { Block, Cell } from "@factory/queries/api/types";
import { describe, expect, test } from "vitest";
import { render } from "../src/terminal.ts";

const cell = (text: string, link: string | null = null): Cell => ({ text, link });
/** It clears the screen of who reads it, and turns around what comes after it. */
const hostile = "a\x1b[2J\x07\x9b1m\x7f\r\0\u202e\n\tb";
const visible = String.raw`a\x1b[2J\x07\x9b1m\x7f\x0d\x00\u202e`;

test.for<{ name: string; block: Block; text: string }>([
  {
    name: "facts, with the values aligned, and the address after the value, unless it is the value",
    block: {
      kind: "facts",
      heading: "Aplicada",
      items: [
        { label: "Versão", value: cell("a@1", "https://a.example/1"), next: [] },
        { label: "Cópia íntegra", value: cell("não"), next: ["factory definition check 1"] },
        { label: "Endereço", value: cell("https://a.example/1", "https://a.example/1"), next: [] },
      ],
    },
    text: `\
APLICADA
Versão         a@1 https://a.example/1
Cópia íntegra  não
  factory definition check 1
Endereço       https://a.example/1`,
  },
  {
    name: "a table, with the columns aligned, and what to run below each row",
    block: {
      kind: "table",
      heading: "Espera uma pessoa",
      columns: ["O quê", "Situação", "Desde"],
      rows: [
        { cells: [cell("acme/app#41 w1"), cell("interrompido"), cell("06:10")], next: ["a", "b"] },
        {
          cells: [cell("w2"), cell("espera a revisão", "https://a.example/88"), cell("—")],
          next: [],
        },
      ],
      empty: null,
    },
    text: `\
ESPERA UMA PESSOA
O quê           Situação                               Desde
acme/app#41 w1  interrompido                           06:10
  a
  b
w2              espera a revisão https://a.example/88  —`,
  },
  {
    name: "a table of a file, where a cell with more than 60 characters does not push the other rows",
    block: {
      kind: "table",
      heading: null,
      columns: ["O quê", "Situação", "Desde"],
      rows: [
        { cells: [cell("#40"), cell("x".repeat(61)), cell("05:31")], next: [] },
        { cells: [cell("#41"), cell("y".repeat(60)), cell("06:10")], next: [] },
      ],
      empty: null,
    },
    text: `\
O quê  Situação${" ".repeat(54)}Desde
#40    ${"x".repeat(61)}  05:31
#41    ${"y".repeat(60)}  06:10`,
  },
  {
    name: "a table without rows, with its phrase",
    block: { kind: "table", heading: "Fila", columns: ["O quê"], rows: [], empty: "Nada." },
    text: "FILA\nNada.",
  },
  {
    name: "a text, whole, behind a bar, without the line breaks of its end",
    block: { kind: "text", heading: "Resultado", text: "one\r\n\n\ttwo\n" },
    text: "RESULTADO\n  | one\n  |\n  | \ttwo",
  },
  {
    name: "lines to copy, without the bar",
    block: { kind: "text", heading: null, text: "factory status\nfactory run" },
    text: "  factory status\n  factory run",
  },
  {
    name: "a note",
    block: { kind: "note", tone: "plain", text: "Nada parou." },
    text: "Nada parou.",
  },
  {
    name: "a note that warns",
    block: { kind: "note", tone: "warn", text: "Só uma parte." },
    text: "Atenção: Só uma parte.",
  },
  {
    name: "a note of what is bad",
    block: { kind: "note", tone: "bad", text: "Está estragado." },
    text: "Atenção: Está estragado.",
  },
])("$name", ({ block, text }) => {
  expect(render([block])).toBe(text);
});

describe("in a window", () => {
  const line = "factory ticket acme/app#41 a1 resume minutes <n>";
  const notices: Block = {
    kind: "table",
    heading: null,
    columns: ["Aviso", "O que houve", "Quem", "Desde"],
    rows: [
      {
        cells: [cell("a1"), cell("Usou 120 de 120 minutos, e mais."), cell("ana"), cell("06:10")],
        next: [line],
      },
      { cells: [cell("a2"), cell("—"), cell("bia"), cell("07:00")], next: [] },
    ],
    empty: null,
  };
  test.for([
    {
      name: "a table that fits is as in a file",
      width: 53,
      text: `\
Aviso  O que houve                       Quem  Desde
a1     Usou 120 de 120 minutos, e mais.  ana   06:10
  ${line}
a2     —                                 bia   07:00`,
    },
    {
      name: "the widest column goes below, even if it would fit alone, without what is absent, with an empty line before the next one; a line to copy is never broken",
      width: 39,
      text: `\
Aviso  Quem  Desde
a1     ana   06:10
  O que houve: Usou 120 de 120 minutos,
    e mais.
  ${line}

a2     bia   07:00`,
    },
    {
      name: "a main column that does not fit does not take the place of the others",
      main: "O que houve",
      width: 30,
      text: `\
Aviso  Quem  Desde
a1     ana   06:10
  O que houve: Usou 120 de 120
    minutos, e mais.
  ${line}

a2     bia   07:00`,
    },
    {
      name: "the main column stays, and wider ones go below",
      main: "O que houve",
      width: 46,
      text: `\
Aviso  O que houve                       Quem
a1     Usou 120 de 120 minutos, e mais.  ana
  Desde: 06:10
  ${line}

a2     —                                 bia
  Desde: 07:00`,
    },
  ])("$name", ({ main, width, text }) => {
    expect(render([{ ...notices, main }], width)).toBe(text);
  });

  test("the first column stays, and its text goes on below itself", () => {
    const refusal = [cell("O PR continua aberto. Feche-o."), cell("06:10")];
    const rows = [{ cells: refusal, next: [] }];
    expect(render([{ ...notices, columns: ["O que houve", "Desde"], rows }], 12)).toBe(`\
O que houve
O PR
continua
aberto.
Feche-o.
  Desde:
    06:10`);
  });

  test("a cell with more than 60 characters makes its column wider, if it fits", () => {
    const rows = ["x".repeat(61), "y"].map((text) => ({
      cells: [cell(text), cell("06:10")],
      next: [],
    }));
    expect(render([{ ...notices, columns: ["a", "b"], rows }], 68)).toBe(
      [`a${" ".repeat(62)}b`, `${"x".repeat(61)}  06:10`, `y${" ".repeat(62)}06:10`].join("\n"),
    );
  });

  test("a fact, a note and a text go on between words; a long word and a line to copy go whole", () => {
    const address = "https://github.com/acme/app/issues/41";
    const blocks: readonly Block[] = [
      {
        kind: "facts",
        heading: null,
        items: [
          { label: "Leitura", value: cell("sem leitura desde 06:30"), next: [] },
          { label: "Onde", value: cell(address), next: [] },
        ],
      },
      { kind: "note", tone: "warn", text: "Use `factory config check`.\nDepois, repita." },
      { kind: "text", heading: "Saída", text: "  one  two, and three\n\nfour" },
      { kind: "text", heading: null, text: line },
    ];
    expect(render(blocks, 24)).toBe(`\
Leitura  sem leitura
         desde 06:30
Onde     ${address}

Atenção: Use
\`factory config check\`.
Depois, repita.

SAÍDA
  |   one  two, and
  | three
  |
  | four

  ${line}`);
  });

  test("a text of outside never looks like a line to copy", () => {
    const act = "factory ticket acme/app#41 cancel";
    for (const title of [`a${" ".repeat(60)}${act}`, `a\n  ${act}`, `\`${"a ".repeat(30)}${act}\``])
      for (let width = 20; width < 100; width += 1) {
        const value = cell(title);
        const blocks: readonly Block[] = [
          { kind: "facts", heading: null, items: [{ label: "Título", value, next: [] }] },
          {
            ...notices,
            rows: [{ cells: ["a", title, "b", "c"].map((each) => cell(each)), next: [] }],
          },
          { kind: "text", heading: "a1", text: title },
        ];
        // A terminal cuts what is longer than its window.
        const seen = render(blocks, width).replace(new RegExp(`.{${width}}`, "g"), "$&\n");
        expect(seen).not.toMatch(/^ {0,2}factory/m);
      }
  });
});

test("between two blocks there is an empty line, and one with nothing to say is left out", () => {
  const note = (text: string): Block => ({ kind: "note", tone: "plain", text });
  const nothing: Block = { kind: "table", heading: "Fila", columns: ["a"], rows: [], empty: null };
  const none: Block = { kind: "facts", heading: "Fila", items: [] };
  expect(render([nothing, note("one"), nothing, none, note("two")])).toBe("one\n\ntwo");
});

test("what controls a terminal is written, and never sent, in every block", () => {
  const next = ["n\x1b"];
  const shown = render([
    {
      kind: "facts",
      heading: hostile,
      items: [{ label: hostile, value: cell(hostile, `x${hostile}`), next }],
    },
    {
      kind: "table",
      heading: null,
      columns: [hostile],
      rows: [{ cells: [cell(hostile, `x${hostile}`)], next }],
      empty: null,
    },
    { kind: "table", heading: null, columns: [], rows: [], empty: hostile },
    { kind: "text", heading: null, text: hostile },
    { kind: "note", tone: "plain", text: hostile },
  ]);
  // In one line, a line break and a tab are spaces. In a text and in a note, they stay.
  const inOneLine = `${visible}  b`;
  const inLines = `${visible}\n\tb`;
  expect(shown.split("\n\n")).toEqual([
    [
      String.raw`A\x1b[2J\x07\x9b1M\x7f\x0d\x00\u202e  B`,
      `${inOneLine}  ${inOneLine} x${inOneLine}`,
      String.raw`  n\x1b`,
    ].join("\n"),
    [inOneLine, `${inOneLine} x${inOneLine}`, String.raw`  n\x1b`].join("\n"),
    inOneLine,
    `  ${inLines.replace("\n", "\n  ")}`,
    inLines,
  ]);
});
