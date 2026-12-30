import type { Change } from "@factory/administration/api/types";
import type { Block, Cell } from "./api/types.ts";

const cell = (text: string): Cell => ({ text, link: null });

export const note = (text: string): Block => ({ kind: "note", tone: "plain", text });

export const lineToCopy = (text: string): Block => ({ kind: "text", heading: null, text });

/** `next`: below the item. */
export const facts = (
  heading: string | null,
  items: readonly (readonly [label: string, value: string, next?: readonly string[]])[],
): Block => ({
  kind: "facts",
  heading,
  items: items.map(([label, value, next = []]) => ({ label, value: cell(value), next })),
});

/** A cell that is null is shown as absent. `empty`: null leaves out a table without rows. `next`: the line below each row, in the same
 *  order. */
export const table = (
  heading: string | null,
  columns: readonly string[],
  rows: readonly (readonly (string | null)[])[],
  { empty = null, next = [] }: { empty?: string | null; next?: readonly string[] } = {},
): Block => ({
  kind: "table",
  heading,
  columns,
  rows: rows.map((cells, index) => ({
    cells: cells.map((text) => cell(text ?? "—")),
    next: next.slice(index, index + 1),
  })),
  empty,
});

export const tableOfChanges = (changes: readonly Change[]) =>
  table(
    null,
    ["Item", "Antes", "Depois"],
    changes.map(({ path, before, after }) => [path, before, after]),
  );
