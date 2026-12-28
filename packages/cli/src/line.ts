import { parseArgs } from "node:util";
import type { Block } from "@factory/queries/api/types";
import { lines, type Line } from "./commands.ts";
import { note } from "./terminal.ts";

export type Read =
  | { readonly kind: "version" }
  | { readonly kind: "help"; readonly blocks: readonly Block[] }
  /** `blocks`: what is wrong, and the help of the noun. */
  | { readonly kind: "invalid"; readonly blocks: readonly Block[] }
  /** `id`: the one that was typed. */
  | { readonly kind: "line"; readonly line: Line; readonly id: string | null };

const options = {
  help: { type: "boolean" },
  version: { type: "boolean" },
  history: { type: "boolean" },
  id: { type: "string" },
} as const;

/** The line, without `factory`. */
export const written = ({ noun, act, option }: Line, id: string | null) =>
  [noun, id === null ? [] : ["--id", id], act ?? [], option ? `--${option}` : []].flat().join(" ");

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
    ofNoun.map((line) => [
      written(line, null),
      line.help.charAt(0).toUpperCase() + line.help.slice(1),
    ]),
  );

type Option = {
  readonly name: string;
  readonly rawName: string;
  readonly value?: string | undefined;
  readonly inlineValue?: boolean | undefined;
};

const identityForm = /^\d+-[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const example = "1-6a3f0c52-0d3b-4d0e-9f57-3c1f2f0a7b11";

function wrongIdentity({ rawName, value, inlineValue }: Option): string | undefined {
  // Without `=`, what begins with `-` is the next option.
  if (!value || (!inlineValue && value.startsWith("-")))
    return `\`${rawName}\` precisa de um valor.`;
  if (identityForm.test(value)) return undefined;
  return `\`${value}\` não é a identidade de um comando. Use uma como \`${example}\`.`;
}

/** What is wrong with the options, when only the ones in `allowed` belong to the line. */
function wrongOption(found: readonly Option[], allowed: readonly string[]): string | undefined {
  for (const [index, option] of found.entries()) {
    const { name, rawName } = option;
    if (!allowed.includes(name)) return `\`${rawName}\` não vale aqui.`;
    if (found.findIndex((other) => other.name === name) < index) {
      return `\`${rawName}\` aparece mais de uma vez.`;
    }
    const problem = name === "id" ? wrongIdentity(option) : undefined;
    if (problem !== undefined) return problem;
  }
  return undefined;
}

/** What is wrong with the words. `line`: the one that they name. */
function wrongWord(
  noun: string,
  words: readonly string[],
  ofNoun: readonly Line[],
  line: Line | undefined,
): string | undefined {
  if (ofNoun.length === 0) return `Não existe \`factory ${noun}\`.`;
  const left = words[line ? 1 : 0];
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
  ];
  return { line, allowed };
}

function readNoun(
  noun: string,
  words: readonly string[],
  found: readonly Option[],
  isHelp: boolean,
): Read {
  const ofNoun = lines.filter((line) => line.noun === noun);
  const { line, allowed } = lineOf(ofNoun, words[0], found);
  const blocks = ofNoun.length === 0 ? generalHelp() : [helpOf(ofNoun)];

  const problem = wrongWord(noun, words, ofNoun, line) ?? wrongOption(found, allowed);
  if (problem !== undefined) return { kind: "invalid", blocks: [note(problem), ...blocks] };
  if (isHelp) return { kind: "help", blocks };
  // The act is missing.
  if (!line) return { kind: "invalid", blocks };
  return { kind: "line", line, id: found.find(({ name }) => name === "id")?.value ?? null };
}
