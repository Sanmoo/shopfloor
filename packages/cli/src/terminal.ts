import type { Block, Cell } from "@factory/queries/api/types";

/** A text of outside cannot change the terminal: what would control it is written, as `\x1b`. A line break and a tab stay. */
const visible = (text: string) =>
  text
    .replaceAll("\r\n", "\n")
    .replace(
      /(?![\n\t])\p{Cc}/gu,
      (control) => `\\x${control.charCodeAt(0).toString(16).padStart(2, "0")}`,
    );

const inOneLine = (text: string) => visible(text).replace(/[\n\t]/g, " ");

const shown = ({ text, link }: Cell) => inOneLine(link === null ? text : `${text} ${link}`);

const indented = (lines: readonly string[]) =>
  lines.map((line) => (line === "" ? line : `  ${line}`));

/** In columns, two spaces apart, with what is right below each row. */
function aligned(
  rows: readonly { readonly cells: readonly string[]; readonly next: readonly string[] }[],
): string[] {
  const widths = (rows[0]?.cells ?? []).map((_, column) =>
    Math.max(...rows.map(({ cells }) => cells[column]!.length)),
  );
  return rows.flatMap(({ cells, next }) => [
    cells
      .map((cell, column) => cell.padEnd(widths[column]!))
      .join("  ")
      .trimEnd(),
    ...indented(next.map(visible)),
  ]);
}

function linesOf(block: Exclude<Block, { kind: "note" }>): readonly string[] {
  switch (block.kind) {
    case "facts":
      return aligned(
        block.items.map(({ label, value, next }) => ({
          cells: [inOneLine(label), shown(value)],
          next,
        })),
      );
    case "table": {
      const { columns, rows, empty } = block;
      if (rows.length === 0) return empty === null ? [] : [inOneLine(empty)];
      return aligned([
        { cells: columns.map(inOneLine), next: [] },
        ...rows.map(({ cells, next }) => ({ cells: cells.map(shown), next })),
      ]);
    }
    case "text":
      return indented(visible(block.text).trimEnd().split("\n"));
  }
}

function written(block: Block): string {
  if (block.kind === "note") {
    return `${block.tone === "plain" ? "" : "Atenção: "}${visible(block.text)}`;
  }
  const lines = linesOf(block);
  const heading = block.heading === null ? [] : [inOneLine(block.heading.toUpperCase())];
  return lines.length === 0 ? "" : [...heading, ...lines].join("\n");
}

/** The blocks as they go to a terminal. */
export function render(blocks: readonly Block[]): string {
  return blocks
    .map(written)
    .filter((text) => text !== "")
    .join("\n\n");
}

export const note = (text: string): Block => ({ kind: "note", tone: "plain", text });

export const linesToCopy = (...lines: readonly string[]): Block => ({
  kind: "text",
  heading: null,
  text: lines.join("\n"),
});
