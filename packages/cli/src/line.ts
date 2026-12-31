import { parseArgs } from "node:util";
import type { Block } from "@factory/queries/api/types";
import { lines, type Line, type Typed } from "./commands.ts";
import { argumentsOf } from "./ready-line.ts";
import { note } from "./terminal.ts";

export type Read =
  | { readonly kind: "version" }
  | { readonly kind: "help"; readonly blocks: readonly Block[] }
  /** `blocks`: what is wrong, and the help of the noun. */
  | { readonly kind: "invalid"; readonly blocks: readonly Block[] }
  | { readonly kind: "line"; readonly line: Line; readonly typed: Typed };

const options = {
  help: { type: "boolean" },
  version: { type: "boolean" },
  history: { type: "boolean" },
  id: { type: "string" },
  limit: { type: "string" },
} as const;

/** The line, without `factory`. */
export const written = ({ noun, act, option }: Line, typed: Typed) =>
  [
    noun,
    typed.id === null ? [] : ["--id", typed.id],
    option ? `--${option}` : [],
    typed.limit === null ? [] : ["--limit", typed.limit],
    // Together: only one `--` may come before the ones that begin with `-`.
    argumentsOf([typed.reference, act, typed.value].filter((word) => word !== null)) || [],
  ]
    .flat()
    .join(" ");

const help = (items: readonly (readonly [line: string, phrase: string])[]): Block => ({
  kind: "facts",
  heading: null,
  items: items.map(([line, phrase]) => ({
    label: `factory ${line}`,
    value: { text: phrase, link: null },
    next: [],
  })),
});

const generalHelp = (): readonly Block[] => [
  help(
    [...Map.groupBy(lines, ({ noun }) => noun)].map(([noun, ofNoun]) => [
      noun,
      ofNoun.map((line) => line.help).join("; "),
    ]),
  ),
  note("Para ver as linhas de um: `factory help config`."),
];

const helpOf = (ofNoun: readonly Line[]) =>
  help(
    ofNoun.map(({ noun, reference, act, option, takes = [], help: phrase }) => [
      [noun, reference ? "<identidade>" : [], act ?? [], option ? `--${option}` : [], takes]
        .flat()
        .join(" "),
      phrase.charAt(0).toUpperCase() + phrase.slice(1),
    ]),
  );

type Option = {
  readonly name: string;
  readonly rawName: string;
  readonly value?: string | undefined;
  readonly inlineValue?: boolean | undefined;
};

/** Of the options that have a value. `what`: what it has to be. */
const forms = new Map([
  [
    "id",
    {
      form: /^\d+-[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/,
      what: "a identidade de um comando. Use uma como `1-6a3f0c52-0d3b-4d0e-9f57-3c1f2f0a7b11`.",
    },
  ],
  ["limit", { form: /^([1-9]\d{0,2}|1000)$/, what: "um número de 1 a 1000. Use um como `50`." }],
]);

function wrongValue({ name, rawName, value, inlineValue }: Option): string | undefined {
  const expected = forms.get(name);
  if (!expected) return undefined;
  // Without `=`, what begins with `-` is the next option.
  if (!value || (!inlineValue && value.startsWith("-")))
    return `\`${rawName}\` precisa de um valor.`;
  return expected.form.test(value) ? undefined : `\`${value}\` não é ${expected.what}`;
}

/** What is wrong with the options, when only the ones in `allowed` belong to the line. */
function wrongOption(found: readonly Option[], allowed: readonly string[]): string | undefined {
  for (const [index, option] of found.entries()) {
    const { name, rawName } = option;
    if (!allowed.includes(name)) return `\`${rawName}\` não vale aqui.`;
    if (found.findIndex((other) => other.name === name) < index) {
      return `\`${rawName}\` aparece mais de uma vez.`;
    }
    const problem = wrongValue(option);
    if (problem !== undefined) return problem;
  }
  return undefined;
}

/** What comes after the act, in a line that takes a commit or a file. */
const valueIn = (words: readonly string[], line: Line | undefined) =>
  line?.takes && line.takes !== "[--limit <n>]" ? words.slice(1, 2) : [];

/** What is wrong with the words. `line`: the one that they name. */
function wrongWord(
  noun: string,
  words: readonly string[],
  ofNoun: readonly Line[],
  line: Line | undefined,
): string | undefined {
  if (ofNoun.length === 0) return `Não existe \`factory ${noun}\`.`;
  const left = words[(line ? 1 : 0) + valueIn(words, line).length];
  return left === undefined ? undefined : `Não entendi \`${left}\`.`;
}

export function readLine(args: readonly string[]): Read {
  // Not `strict`: its error only says which option is wrong in the middle of a sentence in English.
  const { tokens } = parseArgs({
    args: [...args],
    options,
    allowPositionals: true,
    strict: false,
    tokens: true,
  });
  const typed = tokens.flatMap((token) => (token.kind === "positional" ? [token.value] : []));
  const found = tokens.filter((token) => token.kind === "option");
  const isHelp = typed[0] === "help" || found.some(({ name }) => name === "help");
  const [noun, ...words] = typed[0] === "help" ? typed.slice(1) : typed;
  if (noun !== undefined) return readNoun(noun, words, found, isHelp);

  const problem = wrongOption(found, ["help", "version"]);
  if (problem !== undefined) return { kind: "invalid", blocks: [note(problem), ...generalHelp()] };
  if (found.some(({ name }) => name === "version")) return { kind: "version" };
  return { kind: "help", blocks: generalHelp() };
}

const hasIdentity = ({ kind }: Line) => kind === "with-identity";

/** The line of the noun that was typed, and the options that belong to it. Without a line, the act is not known or is missing. */
function lineOf(
  ofNoun: readonly Line[],
  act: string | undefined,
  found: readonly Option[],
): { readonly line: Line | undefined; readonly allowed: readonly string[] } {
  const has = (option: string) => found.some(({ name }) => name === option);
  const named = ofNoun.filter((line) => line.act === (act ?? null));
  // `--id` is of an act, which is missing: a line of the CLI was copied by half.
  const isHalf = act === undefined && has("id") && !named.some(hasIdentity);
  const line = isHalf ? undefined : (named.find(({ option }) => option && has(option)) ?? named[0]);
  const allowed = [
    "help",
    ...((line ? [line] : ofNoun).some(hasIdentity) ? ["id"] : []),
    ...named.flatMap(({ option }) => option ?? []),
    ...(line?.takes === "[--limit <n>]" ? ["limit"] : []),
  ];
  return { line, allowed };
}

/** The identity, in a noun that has it, and the words after it. */
function splitReference(
  ofNoun: readonly Line[],
  typed: readonly string[],
): readonly [reference: string | null, words: readonly string[]] {
  if (!ofNoun.some(({ reference }) => reference)) return [null, typed];
  const [reference = null, ...words] = typed;
  return [reference, words];
}

/** The act is in the place of the identity. */
function lackingReference(ofNoun: readonly Line[], reference: string | null): string | undefined {
  const thing = ofNoun.find(({ act }) => act !== null && act === reference)?.reference;
  return thing && `Falta a identidade ${thing}.`;
}

/** What is missing after the act. */
function lackingValue(line: Line | undefined, value: string | null): string | undefined {
  if (value !== null) return undefined;
  if (line?.takes === "<commit>") return "Falta o commit.";
  return line?.takes === "<arquivo>" ? "Falta o arquivo." : undefined;
}

function readNoun(
  noun: string,
  typed: readonly string[],
  found: readonly Option[],
  isHelp: boolean,
): Read {
  const ofNoun = lines.filter((line) => line.noun === noun);
  const [reference, words] = splitReference(ofNoun, typed);
  const { line, allowed } = lineOf(ofNoun, words[0], found);
  const blocks = ofNoun.length === 0 ? generalHelp() : [helpOf(ofNoun)];

  const problem =
    lackingReference(ofNoun, isHelp ? null : reference) ??
    wrongWord(noun, words, ofNoun, line) ??
    wrongOption(found, allowed);
  if (problem !== undefined) return { kind: "invalid", blocks: [note(problem), ...blocks] };
  if (isHelp) return { kind: "help", blocks };
  const [value = null] = valueIn(words, line);
  const missing = lackingValue(line, value);
  if (missing !== undefined) return { kind: "invalid", blocks: [note(missing), ...blocks] };
  // The act is missing.
  if (!line) return { kind: "invalid", blocks };
  const valueOf = (option: string) => found.find(({ name }) => name === option)?.value ?? null;
  const options = { id: valueOf("id"), limit: valueOf("limit") };
  return { kind: "line", line, typed: { ...options, reference, value } };
}
