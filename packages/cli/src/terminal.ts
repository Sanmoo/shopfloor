import type { Block, Cell } from "@factory/queries/api/types";

/** A text of outside cannot change the terminal: what would control it, or the order of its letters, is written, as `\x1b` and `\u202e`.
 *  A line break and a tab stay. */
const visible = (text: string) =>
  text.replaceAll("\r\n", "\n").replace(/(?![\n\t])[\p{Cc}\p{Bidi_Control}]/gu, (control) => {
    const code = control.charCodeAt(0).toString(16);
    return code.length > 2 ? `\\u${code.padStart(4, "0")}` : `\\x${code.padStart(2, "0")}`;
  });

const inOneLine = (text: string) => visible(text).replace(/[\n\t]/g, " ");

/** An address that is its own text goes once. */
const shown = ({ text, link }: Cell) =>
  inOneLine(link === null || link === text ? text : `${text} ${link}`);

/** Of the window. null: what goes to a file or to a program has each row in one line. */
export type Width = number | null;

/** What is between backticks goes whole, if it fits: half of a command may be another command. */
const wordsOf = (line: string, width: number) =>
  [...line.matchAll(/\s*(?:`[^`]*`|\S)+/g)].flatMap(([word]) =>
    word.trimStart().length > width ? word.match(/\s*\S+/g)! : word,
  );

/** A line, broken between words where the window ends. `first` and `rest`: what comes before the first line, and before the others. */
function wrapped(text: string, width: Width, first = "", rest = first): string[] {
  if (width === null) return [`${first}${text}`.trimEnd()];
  const [start = "", ...words] = wordsOf(text, width);
  const lines: string[] = [];
  let line = first + start;
  for (const word of words) {
    if (line.length + word.length > width) {
      lines.push(line);
      line = rest + word.trimStart();
    } else line += word;
  }
  return [...lines, line.trimEnd()];
}

const widthsOf = (rows: readonly (readonly string[])[], limit: number) =>
  (rows[0] ?? []).map((_, column) =>
    Math.max(0, ...rows.map((cells) => cells[column]!.length).filter((each) => each <= limit)),
  );

/** Without a window, a longer cell only takes its own row out of the columns. If it made its column wider, one reason of a whole paragraph
 *  would push away what comes after it, in every row. */
const widest = 60;

type Row = { readonly cells: readonly string[]; readonly below: readonly string[] };

/** In columns, two spaces apart, with what is right below each row. */
function aligned(rows: readonly Row[], width: Width): readonly string[] {
  const allCells = rows.map(({ cells }) => cells);
  const widths = widthsOf(allCells, width === null ? widest : Infinity);
  return rows.flatMap(({ cells, below }) => {
    const before = cells.slice(0, -1).map((cell, column) => `${cell.padEnd(widths[column]!)}  `);
    const start = before.join("");
    return [...wrapped(cells.at(-1)!, width, start, " ".repeat(start.length)), ...below];
  });
}

/** Never broken: who copies one takes it whole. */
const toCopy = (lines: readonly string[]) => lines.map((line) => `  ${visible(line)}`);

/** In a window, the first column stays. Then the main one, and the narrowest of the others, while they fit. What is in the rest goes below
 *  each row, after the name of its column. */
function tableOf({ columns, rows, main }: Extract<Block, { kind: "table" }>, width: Width) {
  const names = columns.map(inOneLine);
  const shownRows = rows.map(({ cells, next }) => ({ cells: cells.map(shown), next }));
  const widths = widthsOf([names, ...shownRows.map(({ cells }) => cells)], Infinity);
  const placeOf = (column: number) =>
    column === 0 ? -2 : columns[column] === main ? -1 : widths[column]!;
  let room = (width ?? Infinity) + 2;
  const inColumns = new Set<number>();
  for (const column of [...widths.keys()].toSorted((one, other) => placeOf(one) - placeOf(other))) {
    const left = room - widths[column]! - 2;
    if (left < 0 && column > 0) continue;
    room = left;
    inColumns.add(column);
  }
  const isInColumns = (_: string, column: number) => inColumns.has(column);
  return aligned(
    [
      { cells: names.filter(isInColumns), below: [] },
      ...shownRows.map(({ cells, next }, index) => {
        const moved = cells.flatMap((cell, column) =>
          inColumns.has(column) || cell === "—"
            ? []
            : wrapped(`${names[column]}: ${cell}`, width, "  ", "    "),
        );
        // Without it, nobody sees where the next one begins.
        const gap = moved.length > 0 && index < rows.length - 1 ? [""] : [];
        return { cells: cells.filter(isInColumns), below: [...moved, ...toCopy(next), ...gap] };
      }),
    ],
    width,
  );
}

function linesOf(block: Exclude<Block, { kind: "note" }>, width: Width): readonly string[] {
  switch (block.kind) {
    case "facts": {
      const rows = block.items.map(({ label, value, next }) => ({
        cells: [inOneLine(label), shown(value)],
        below: toCopy(next),
      }));
      return aligned(rows, width);
    }
    case "table":
      if (block.rows.length > 0) return tableOf(block, width);
      return block.empty === null ? [] : [inOneLine(block.empty)];
    case "text": {
      const lines = visible(block.text).trimEnd().split("\n");
      // Without a heading, they are lines to copy. The bar says that the others are not, whoever wrote them.
      if (block.heading === null) return toCopy(lines);
      return lines.flatMap((line) => wrapped(line, width, "  | "));
    }
  }
}

function written(block: Block, width: Width): string {
  if (block.kind === "note") {
    const text = `${block.tone === "plain" ? "" : "Atenção: "}${visible(block.text)}`;
    const lines = text.split("\n").flatMap((line) => wrapped(line, width));
    return lines.join("\n");
  }
  const lines = linesOf(block, width);
  const heading = block.heading === null ? [] : [inOneLine(block.heading.toUpperCase())];
  return lines.length === 0 ? "" : [...heading, ...lines].join("\n");
}

/** The blocks as they go to a terminal. */
export function render(blocks: readonly Block[], width: Width = null): string {
  return blocks
    .map((block) => written(block, width))
    .filter((text) => text !== "")
    .join("\n\n");
}

export const note = (text: string): Block => ({ kind: "note", tone: "plain", text });

export const linesToCopy = (...lines: readonly string[]): Block => ({
  kind: "text",
  heading: null,
  text: lines.join("\n"),
});
