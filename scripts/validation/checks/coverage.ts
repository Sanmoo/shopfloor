import { existsSync, readdirSync, readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { productionCode, testFiles, type Context, type Outcome } from "../check.ts";
import type { Failure } from "../judge.ts";
import { isOnlyForFull } from "../select.ts";

/** A stretch of a text, from `start` to before `end`. */
type Span = { readonly start: number; readonly end: number };

/** The functions of one loaded file, as V8 writes them: the outer before the inner, in functions and in ranges. */
type Load = readonly {
  readonly ranges: readonly {
    readonly startOffset: number;
    readonly endOffset: number;
    readonly count: number;
  }[];
}[];

type FileCoverage = {
  readonly lacks: readonly Failure[];
  readonly badExceptions: readonly Failure[];
  readonly excused: readonly string[];
};

const contract = /^src\/[^/]+\/api\//;
const testMechanism =
  /^src\/shared\/(contract-cases|controlled-clock|machine-needs|provider-double)\//;

export function filesToCover(context: Context, part: string): readonly string[] {
  return productionCode(context, part).filter(
    (file) => file.endsWith(".ts") && !contract.test(file) && !testMechanism.test(file),
  );
}

/** Only for a part that runs its own tests. Those of `test/full/` do not count. */
export function measuresCoverage(context: Context, part: string): boolean {
  const folder = `src/${part}`;
  return (
    context.mode === "ci" &&
    testFiles(context, folder).some((file) => !isOnlyForFull(file)) &&
    filesToCover(context, part).length > 0
  );
}

/**
 * `folder` is where V8 wrote what the tests of the part ran, and `missing`, the pieces of the
 * machine that some of them did not find: with one, the lack of coverage does not fail.
 */
export function judgeCoverage(
  context: Context,
  part: string,
  folder: string,
  missing: readonly string[],
): Outcome {
  const loads = readLoads(folder);
  if (loads.size === 0) {
    return { failures: [{ where: `cobertura: src/${part}`, reason: "não deixou resultado" }] };
  }
  const files = filesToCover(context, part).map((file) => {
    const path = join(context.root, file);
    return judgeFile(file, readFileSync(path, "utf8"), loads.get(pathToFileURL(path).href) ?? []);
  });
  const lacks = files.flatMap((file) => file.lacks);
  const badExceptions = files.flatMap((file) => file.badExceptions);
  const pieces = [...new Set(missing)].join(", ");
  return {
    failures: pieces ? badExceptions : [...badExceptions, ...lacks],
    notes: {
      Dispensados: files.flatMap(({ excused }) => excused),
      Avisos: pieces
        ? lacks.map(({ where, reason }) => `${where}: ${reason}. Não reprova: falta ${pieces}`)
        : [],
    },
  };
}

/** By the address of the file. A test may start other processes, and each one leaves its own. */
function readLoads(folder: string): ReadonlyMap<string, readonly Load[]> {
  const loads = new Map<string, Load[]>();
  if (!existsSync(folder)) return loads;
  for (const name of readdirSync(folder)) {
    const { result } = JSON.parse(readFileSync(join(folder, name), "utf8"));
    for (const { url, functions } of result) {
      const address = url.split("?")[0];
      loads.set(address, [...(loads.get(address) ?? []), functions]);
    }
  }
  return loads;
}

function judgeFile(file: string, source: string, loads: readonly Load[]): FileCoverage {
  // Spaces take the place of the types: the offsets of V8 are also those of the source.
  const text = stripTypeScriptTypes(source);
  if (loads.length === 0) {
    const isEmpty = codeWithin(text, { start: 0, end: text.length }) === null;
    const lacks = isEmpty ? [] : [{ where: file, reason: "nenhum teste da parte o carrega" }];
    return { lacks, badExceptions: [], excused: [] };
  }
  const lines = linesOf(source);
  const uncovered = uncoveredBy(loads, text);
  const exceptions = lines.flatMap((line, index) => {
    if (!/^\s*\/\/\s*uncovered\b/.test(line.text)) return [];
    const reach = reachOf(lines, index, uncovered);
    const reason = /^\s*\/\/ uncovered -- (.*\S)/.exec(line.text)?.[1];
    const problem = reason
      ? problemOf(reach, lines[index + 1], loads, text, uncovered)
      : "não tem motivo: escreva `// uncovered -- <motivo>`";
    return [{ where: `${file}:${index + 1}`, reach, reason, problem }];
  });
  const valid = exceptions.filter(({ problem }) => problem === null);
  const left = valid.reduce(
    (spans, { reach }) => spans.flatMap((span) => outside(span, reach)),
    uncovered,
  );
  return {
    lacks: left.flatMap((span) => {
      const code = codeWithin(text, span);
      return code ? [lackOf(file, source, lines, code)] : [];
    }),
    badExceptions: exceptions.flatMap(({ where, problem }) =>
      problem === null ? [] : [{ where, reason: `a exceção de cobertura ${problem}` }],
    ),
    excused: valid.map(({ where, reason }) => `${where}: sem cobertura: ${reason}`),
  };
}

function lackOf(file: string, source: string, lines: readonly Line[], code: Span): Failure {
  const lineAt = (offset: number) => lines.findLastIndex(({ start }) => start <= offset) + 1;
  const [first, last] = [lineAt(code.start), lineAt(code.end - 1)];
  const [firstLine = ""] = source.slice(code.start, code.end).split("\n");
  return {
    where: `${file}:${first === last ? first : `${first}-${last}`}`,
    reason: `sem cobertura: \`${firstLine.trim()}\``,
  };
}

/** What no load ran. */
function uncoveredBy(loads: readonly Load[], text: string): readonly Span[] {
  const ran = new Uint8Array(text.length);
  for (const load of loads) {
    const own = new Uint8Array(text.length);
    for (const { startOffset, endOffset, count } of load.flatMap(({ ranges }) => ranges)) {
      own.fill(count > 0 ? 1 : 0, startOffset, endOffset);
    }
    own.forEach((value, offset) => (ran[offset] ||= value));
  }
  const spans: Span[] = [];
  let start = ran.indexOf(0);
  while (start !== -1) {
    const next = ran.indexOf(1, start);
    const end = next === -1 ? text.length : next;
    spans.push({ start, end });
    start = next === -1 ? -1 : ran.indexOf(0, end);
  }
  return spans;
}

/** Without the spaces, the comments and the ends of blocks around it. Null when nothing else is there. */
function codeWithin(text: string, { start, end }: Span): Span | null {
  const nothing = /(?:[\s;)\]}]|\/\/.*|\/\*[^]*?\*\/)*/y;
  nothing.lastIndex = start;
  nothing.exec(text);
  const first = nothing.lastIndex;
  if (first >= end) return null;
  return { start: first, end: first + text.slice(first, end).trimEnd().length };
}

type Line = Span & { readonly text: string; readonly indentation: number };

function linesOf(source: string): readonly Line[] {
  let start = 0;
  return source.split("\n").map((text) => {
    const line = { text, start, end: start + text.length, indentation: text.search(/\S/) };
    start = line.end + 1;
    return line;
  });
}

const blank = -1;
const controlHeader = /^\s*(\} )?(if|else|for|while|do|try|catch|finally|switch|case|default)\b/;

function reachOf(lines: readonly Line[], comment: number, uncovered: readonly Span[]): Span {
  return (
    blockReach(lines, comment, uncovered) ?? {
      start: lines[comment]?.end ?? 0,
      end: lines[lastLineOfInstruction(lines, comment)]?.end ?? 0,
    }
  );
}

/** The next line, those of greater indentation, and the one that closes the block. */
function lastLineOfInstruction(lines: readonly Line[], comment: number): number {
  const indentation = lines[comment]?.indentation ?? 0;
  let last = comment + 1;
  for (const line of lines.slice(comment + 2)) {
    const isInside = line.indentation === blank || line.indentation > indentation;
    const isEnd = line.indentation === indentation && /^\s*[)\]}]/.test(line.text);
    if (!isInside && !isEnd) break;
    last += 1;
    // The end of a list of conditions, unlike this one, still has the block after it.
    if (isEnd && line.text.trimStart().startsWith("}")) break;
  }
  return last;
}

/** The whole block, when the comment is the first line of the block of an `if`, an `else`, a `catch`… */
function blockReach(
  lines: readonly Line[],
  comment: number,
  uncovered: readonly Span[],
): Span | null {
  const opening = lines[comment - 1];
  if (!opening?.text.endsWith("{")) return null;
  // A condition in many lines: the word that begins it is above, at the same indentation.
  const header = /^\s*\)/.test(opening.text)
    ? lines.slice(0, comment - 1).findLast(({ indentation }) => indentation === opening.indentation)
    : opening;
  if (!header || !controlHeader.test(header.text)) return null;
  const closing = lines.find(
    ({ indentation }, index) =>
      index > comment && indentation !== blank && indentation <= opening.indentation,
  );
  if (!closing) return null;
  const brace = opening.end - 1;
  // V8 counts the `else` and the `catch` with their block, but not the condition of an `if`.
  const around = uncovered.find(({ start, end }) => start <= brace && brace < end);
  return {
    start: Math.max(header.start, around?.start ?? brace),
    end: closing.start + closing.indentation + 1,
  };
}

function problemOf(
  reach: Span,
  next: Line | undefined,
  loads: readonly Load[],
  text: string,
  uncovered: readonly Span[],
): string | null {
  const isFunction = loads.flat().some(({ ranges: [range] }) => {
    if (!range || !next) return false;
    const begins = range.startOffset >= next.start && range.startOffset < next.end;
    // A function that is only an argument has something after it.
    return begins && /^[\s;,]*$/.test(text.slice(range.endOffset, reach.end));
  });
  if (isFunction || /^\s*(export )?(default )?(abstract )?class\b/.test(next?.text ?? "")) {
    return "está sobre uma função, um método ou uma classe";
  }
  const excuses = uncovered.some((span) => {
    const common = { start: Math.max(span.start, reach.start), end: Math.min(span.end, reach.end) };
    return common.start < common.end && codeWithin(text, common) !== null;
  });
  return excuses ? null : "não cobre nada descoberto";
}

function outside(span: Span, hole: Span): readonly Span[] {
  return [
    { start: span.start, end: Math.min(span.end, hole.start) },
    { start: Math.max(span.start, hole.end), end: span.end },
  ].filter(({ start, end }) => start < end);
}
