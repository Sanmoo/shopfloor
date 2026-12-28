import type { Change } from "@factory/administration/api/types";
import type { Block, Cell } from "./api/types.ts";

const cell = (text: string): Cell => ({ text, link: null });

export const note = (text: string): Block => ({ kind: "note", tone: "plain", text });

/** `next`: below the item. */
export const facts = (
  heading: string | null,
  items: readonly (readonly [label: string, value: string, next?: readonly string[]])[],
): Block => ({
  kind: "facts",
  heading,
  items: items.map(([label, value, next = []]) => ({ label, value: cell(value), next })),
});

/** A cell that is null is shown as absent. `empty`: null leaves out a table without rows. `next`: below each row. */
export const table = (
  heading: string | null,
  columns: readonly string[],
  rows: readonly (readonly (string | null)[])[],
  { empty = null, next = [] }: { empty?: string | null; next?: readonly string[] } = {},
): Block => ({
  kind: "table",
  heading,
  columns,
  rows: rows.map((cells) => ({ cells: cells.map((text) => cell(text ?? "—")), next })),
  empty,
});

export const tableOfChanges = (changes: readonly Change[]) =>
  table(
    null,
    ["Item", "Antes", "Depois"],
    changes.map(({ path, before, after }) => [path, before, after]),
  );
