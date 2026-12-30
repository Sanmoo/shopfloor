import type { Block, Cell } from "@factory/queries/api/types";
import { expect, test } from "vitest";
import { render } from "../src/terminal.ts";

const cell = (text: string, link: string | null = null): Cell => ({ text, link });
/** It clears the screen of who reads it. */
const hostile = "a\x1b[2J\x07\x9b1m\x7f\r\0\n\tb";
const visible = String.raw`a\x1b[2J\x07\x9b1m\x7f\x0d\x00`;

test.for<{ name: string; block: Block; text: string }>([
  {
    name: "facts, with the values aligned, and the address after the value",
    block: {
      kind: "facts",
      heading: "Aplicada",
      items: [
        { label: "Versão", value: cell("a@1", "https://a.example/1"), next: [] },
        { label: "Cópia íntegra", value: cell("não"), next: ["factory definition check 1"] },
      ],
    },
    text: `\
APLICADA
Versão         a@1 https://a.example/1
Cópia íntegra  não
  factory definition check 1`,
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
    name: "a table without rows, with its phrase",
    block: { kind: "table", heading: "Fila", columns: ["O quê"], rows: [], empty: "Nada." },
    text: "FILA\nNada.",
  },
  {
    name: "a text, whole and indented, without the line breaks of its end",
    block: { kind: "text", heading: "Resultado", text: "one\r\n\n\ttwo\n" },
    text: "RESULTADO\n  one\n\n  \ttwo",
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
      items: [{ label: hostile, value: cell(hostile, hostile), next }],
    },
    {
      kind: "table",
      heading: null,
      columns: [hostile],
      rows: [{ cells: [cell(hostile, hostile)], next }],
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
      String.raw`A\x1b[2J\x07\x9b1M\x7f\x0d\x00  B`,
      `${inOneLine}  ${inOneLine} ${inOneLine}`,
      String.raw`  n\x1b`,
    ].join("\n"),
    [inOneLine, `${inOneLine} ${inOneLine}`, String.raw`  n\x1b`].join("\n"),
    inOneLine,
    `  ${inLines.replace("\n", "\n  ")}`,
    inLines,
  ]);
});
