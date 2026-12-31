import type { StartRequest } from "../api/work-runs.ts";
import type { Process } from "./process.ts";

/** What the calculation and the checks read from the bound version. */
export type BoundDefinition = {
  readonly processes: Readonly<Record<string, Process>>;
  readonly targets: Readonly<Record<string, object>>;
};

const mebibyte = 1024 * 1024;
const maxFileBytes = mebibyte;
const maxBytes = 4 * mebibyte;
const maxPathCharacters = 1024;
/** Execution writes them, next to the files of the request. */
const ownFiles = ["request/change.json", "request/checkouts.json"];

export const isWholeAboveZero = (value: number) => Number.isSafeInteger(value) && value > 0;

function pathProblem(path: string): string | undefined {
  if (Array.from(path).length > maxPathCharacters)
    return "o caminho de um arquivo passa de 1.024 caracteres";
  const [folder, ...names] = path.split("/");
  if (folder !== "request" || names.length === 0)
    return `o arquivo "${path}" não está em \`request/\``;
  if (names.some((name) => ["", ".", ".."].includes(name)))
    return `o caminho "${path}" tem um segmento vazio, \`.\` ou \`..\``;
  if (ownFiles.includes(path)) return `quem escreve o arquivo "${path}" é a própria Factory`;
  return undefined;
}

function filesProblem(
  files: StartRequest["files"],
  bytesOf: (text: string) => number,
): string | undefined {
  const known = new Set<string>();
  let total = 0;
  for (const { path, text } of files) {
    const problem = pathProblem(path);
    if (problem !== undefined) return problem;
    if (known.has(path)) return `o arquivo "${path}" vem duas vezes`;
    known.add(path);
    const bytes = bytesOf(text);
    if (bytes > maxFileBytes) return `o arquivo "${path}" passa de 1 MiB`;
    total += bytes;
  }
  return total > maxBytes ? "os arquivos passam de 4 MiB, somados" : undefined;
}

/** `definition`: null when it cannot be read. `bytesOf`: the size of a text in UTF-8. */
export function requestProblem(
  { reserve, process, targets, files }: StartRequest,
  definition: BoundDefinition | null,
  bytesOf: (text: string) => number,
): string | undefined {
  if (!isWholeAboveZero(reserve.minutes))
    return "os minutos não são um número inteiro acima de zero";
  if (!isWholeAboveZero(reserve.costMicroUsd))
    return "o custo não é um número inteiro acima de zero";
  if (targets.length === 0) return "não há nenhum alvo";
  return (
    filesProblem(files, bytesOf) ??
    (definition ? citationProblem(process, targets, definition) : undefined)
  );
}

/** What the request cites and the version does not have. */
function citationProblem(
  process: string,
  targets: StartRequest["targets"],
  definition: BoundDefinition,
): string | undefined {
  if (!Object.hasOwn(definition.processes, process))
    return `a versão da Definição não tem o processo "${process}"`;
  const unknown = targets.find(({ name }) => !Object.hasOwn(definition.targets, name));
  return unknown && `a versão da Definição não tem o alvo "${unknown.name}"`;
}

const contentOf = (request: StartRequest) =>
  JSON.stringify([
    request.unit,
    request.definition,
    request.process,
    request.targets.map(({ repository, name }) => [repository, name]),
    request.reserve.minutes,
    request.reserve.costMicroUsd,
    request.allowedDestinations,
    request.allocation,
    request.files.map(({ path, text }) => [path, text]),
  ]);

export const isSameContent = (one: StartRequest, other: StartRequest): boolean =>
  contentOf(one) === contentOf(other);
