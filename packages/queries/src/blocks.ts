import type { Change } from "@factory/administration/api/types";
import type { Block, Cell } from "./api/types.ts";

const cell = (text: string): Cell => ({ text, link: null });

export const note = (text: string): Block => ({ kind: "note", tone: "plain", text });

/** Of a record that cannot be read: a view that has it is not whole. */
export const damaged = (text = ""): Block => ({
  kind: "note",
  tone: "bad",
  text: `${text}Siga «Registro estragado», no guia de instalação.`,
});

export const lineToCopy = (text: string): Block => ({ kind: "text", heading: null, text });

/** `next`: below the item. */
export const facts = (
  heading: string | null,
  items: readonly (readonly [label: string, value: string | Cell, next?: readonly string[]])[],
): Block => ({
  kind: "facts",
  heading,
  items: items.map(([label, value, next = []]) => ({
    label,
    value: typeof value === "string" ? cell(value) : value,
    next,
  })),
});

/** A cell that is null is shown as absent. `empty`: null leaves out a table without rows. `next`: what is below each row, in the same
 *  order. null: that row has none. `main`: as in `Block`. */
export const table = (
  heading: string | null,
  columns: readonly string[],
  rows: readonly (readonly (string | null)[])[],
  {
    empty = null,
    next = [],
    main,
  }: {
    empty?: string | null;
    next?: readonly (string | readonly string[] | null)[];
    main?: string;
  } = {},
): Block => ({
  kind: "table",
  heading,
  columns,
  main,
  rows: rows.map((cells, index) => ({
    cells: cells.map((text) => cell(text ?? "—")),
    next: [next[index] ?? []].flat(),
  })),
  empty,
});

/** At the end of a list with one more than `limit`. */
export const onlyNewest = (limit: number): Block =>
  note(
    `${limit === 1 ? "Só o mais recente." : `Só os ${limit} mais recentes.`} Para ver mais: \`--limit\`.`,
  );

export const tableOfChanges = (changes: readonly Change[]) =>
  table(
    null,
    ["Item", "Antes", "Depois"],
    changes.map(({ path, before, after }) => [path, before, after]),
  );
