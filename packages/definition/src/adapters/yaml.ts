import { isUtf8 } from "node:buffer";
import {
  type Document,
  isAlias,
  isCollection,
  isMap,
  isNode,
  isScalar,
  isSeq,
  LineCounter,
  type Node,
  parseDocument,
  visit,
} from "yaml";
import { pathOf } from "../domain/diagnostic.ts";

export type Position = { readonly line: number; readonly column: number | null };
/** `value` of a list or an object is its key. `key` of an item without one is the first key inside it. */
export type Place = { readonly key: Position; readonly value: Position };
/** `why`: never the text of the file, which may be a credential. The message of `yaml` has it. */
export type YamlProblem = Position & { readonly why: string };

export type Yaml =
  | { readonly kind: "read"; readonly value: unknown; readonly places: ReadonlyMap<string, Place> }
  | { readonly kind: "refused"; readonly problems: readonly YamlProblem[] };

const notValid = (what: string) => `O arquivo não é YAML válido: ${what}.`;
const notAccepted = (what: string) => `A Definição não aceita ${what}.`;

function refusedKey(value: unknown): string | null {
  if (typeof value !== "string") return "chave que não é texto";
  // No field and no name has them. Without the space, the value, which may be a credential, is part of the key.
  return /[:/]/.test(value) ? "chave com `:` ou `/`; depois de `:` vai um espaço" : null;
}

/** What `yaml` accepts, and the language does not. */
function refusedForm(node: Node, isKey: boolean): string | null {
  if (isAlias(node)) return "alias";
  if (node.anchor) return "âncora";
  if (node.tag) return "tag";
  const value = isScalar(node) ? node.value : undefined;
  if (isKey) return refusedKey(value);
  if (typeof value === "number" && !Number.isFinite(value)) return "`NaN` nem infinito";
  return null;
}

/** Where a node begins, with its anchor or its tag, which its range may leave out. */
function startOf(node: Node, text: string): number {
  // Every node that came from a text has a range.
  const start = node.range![0];
  if (node.anchor) return text.lastIndexOf(`&${node.anchor}`, start);
  if (!node.tag) return start;
  const mark = text.lastIndexOf("!", start);
  return text[mark - 1] === "!" ? mark - 1 : mark;
}

function problemsIn(
  document: Document.Parsed,
  text: string,
  at: (offset: number) => Position,
  isOurs: boolean,
): YamlProblem[] {
  const syntax = document.errors.find(({ code }) => code !== "DUPLICATE_KEY");
  // What comes after it is only a consequence.
  if (syntax) {
    const what =
      syntax.code === "MULTIPLE_DOCS" ? "há mais de um documento" : "a sintaxe está errada";
    return [{ line: at(syntax.pos[0]).line, column: null, why: notValid(what) }];
  }
  const found = document.errors.map(({ pos }) => ({
    ...at(pos[0]),
    why: notValid("há uma chave repetida"),
  }));
  if (!isOurs) return found;
  // It changes what the values are: `010` would be 8.
  if (document.directives.yaml.version !== "1.2") {
    found.push({ ...at(text.search(/^%YAML/m)), why: notAccepted("YAML 1.1, só 1.2") });
  }
  visit(document, (place, node) => {
    if (!isNode(node)) return;
    const what = refusedForm(node, place === "key");
    if (what !== null) found.push({ ...at(startOf(node, text)), why: notAccepted(what) });
  });
  return found;
}

type Child = { readonly path: string; readonly node: unknown; readonly key?: Position };

function childrenOf(node: unknown, path: string, at: (offset: number) => Position): Child[] {
  if (isSeq(node))
    return node.items.map((item, index) => ({ path: pathOf(path, index), node: item }));
  if (!isMap(node)) return [];
  return node.items.map(({ key, value }) => ({
    path: pathOf(path, String(key)),
    node: value,
    // Every key that came from a text has a range.
    key: at((key as Node).range![0]),
  }));
}

/** Where everything in the file is, by its path. */
function* placesIn(
  { path, node, key }: Child,
  at: (offset: number) => Position,
): Generator<[string, Place]> {
  const children = childrenOf(node, path, at);
  // Without a node, as in `? key`, there is only the key.
  const start = isNode(node) ? at(node.range![0]) : key!;
  const own = key ?? children[0]?.key ?? start;
  yield [path, { key: own, value: isCollection(node) ? own : start }];
  for (const child of children) yield* placesIn(child, at);
}

/** `isOurs`: a file of the language. Another one may use everything that YAML has. */
function read(text: string, path: string, firstLine: number, isOurs: boolean): Yaml {
  const lineCounter = new LineCounter();
  // Without the level, `yaml` writes a part of the text to the stderr of the Factory.
  const document = parseDocument(text, { lineCounter, logLevel: "error" });
  const at = (offset: number): Position => {
    const { line, col } = lineCounter.linePos(offset);
    return { line: line + firstLine - 1, column: col };
  };
  const problems = problemsIn(document, text, at, isOurs);
  if (problems.length > 0) return { kind: "refused", problems };
  const start = { line: 1, column: 1 };
  const places = new Map(placesIn({ path, node: document.contents, key: start }, at));
  try {
    return { kind: "read", value: document.toJS(), places };
  } catch {
    // An alias of nothing, or too many of them. It has no position.
    const why = notValid("a sintaxe está errada");
    return { kind: "refused", problems: [{ line: firstLine, column: null, why }] };
  }
}

/** A whole file of the language. `path`: the one of its root, in the places. */
export function readYaml(content: Uint8Array, path: string): Yaml {
  if (isUtf8(content)) return read(new TextDecoder().decode(content), path, 1, true);
  // The byte of a line break is never part of another character.
  const lines = Buffer.from(content).toString("latin1").split("\n");
  const line = lines.findIndex((text) => !isUtf8(Buffer.from(text, "latin1"))) + 1;
  return {
    kind: "refused",
    problems: [{ line, column: null, why: notValid("o texto não é UTF-8") }],
  };
}

/** The YAML between the first line of a `SKILL.md`, `---`, and the next one. Without them, it reads as `null`. */
export function readHeader(content: Uint8Array, path: string): Yaml {
  // The Pi does not see a header after a byte order mark.
  const text = new TextDecoder("utf-8", { ignoreBOM: true }).decode(content);
  const header = /---[ \t]*\r?\n([^]*?)^---[ \t]*\r?$/my.exec(text)?.[1] ?? "";
  return read(header, path, 2, false);
}
