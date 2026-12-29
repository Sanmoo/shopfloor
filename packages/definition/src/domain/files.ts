import type { Diagnostic } from "../api/types.ts";
import { errorIn, inOrder } from "./diagnostic.ts";
import { isName, nameRule } from "./names.ts";

/** What a commit says about a file, before anyone reads it. `path`: from the root, decoded as UTF-8. `size`: in bytes, 0 for a submodule. */
export type ListedFile = {
  readonly path: string;
  readonly kind: "file" | "executable" | "link" | "submodule";
  readonly size: number;
};

/** Whether a path is part of the Definition. The rest of the repository is ignored. */
export const isOfDefinition = (path: string): boolean =>
  path === "factory.yaml" || /^(agents|processes|prompts|skills|environments)(\/|$)/.test(path);

const mebibyte = 1024 * 1024;
const limits = { files: 2_000, bytes: 20 * mebibyte, yamlBytes: mebibyte };

const unexpected = (file: string, why: string): Diagnostic => ({
  ...errorIn(
    "unexpected-file",
    null,
    `\`${file}\` não pode estar aqui: ${why}.`,
    "Corrija ou tire o arquivo.",
  ),
  file,
  line: null,
  column: null,
});

const tooLarge = (file: string | null, message: string): Diagnostic => ({
  ...errorIn(
    "definition-too-large",
    null,
    message,
    "Deixe nas pastas da Definição só o que os agentes usam.",
  ),
  file,
  line: null,
  column: null,
});

const count = (value: number) => value.toLocaleString("pt-BR");

type Misplaced = readonly [file: string, why: string];
const wrongName = `o nome só pode ter ${nameRule}`;

/** Whatever is in the folder of a skill or of an environment is part of it. */
function misplacedFolder(path: string, paths: ReadonlySet<string>): Misplaced | null {
  const [folder, name = "", ...rest] = path.split("/");
  if (rest.length === 0) return [path, "um arquivo daqui fica dentro de uma pasta com nome"];
  const component = `${folder}/${name}`;
  if (!isName(name)) return [component, wrongName];
  if (folder === "environments" || paths.has(`${component}/SKILL.md`)) return null;
  return [component, "falta o `SKILL.md`"];
}

/** What is wrong with where a file is, and the file or the folder to blame. */
function misplaced({ path, kind }: ListedFile, paths: ReadonlySet<string>): Misplaced | null {
  if (kind === "link") return [path, "é um link simbólico"];
  if (kind === "submodule") return [path, "é um submódulo"];
  // What a name that is not UTF-8 becomes when it is decoded.
  if (path.includes("\uFFFD")) return [path, "o nome não é UTF-8"];
  // Git accepts these in a commit made by hand, and they lead out of the folder where the file is written.
  if (path.split("/").some((part) => ["", ".", ".."].includes(part)))
    return [path, "o caminho tem `.`, `..` ou uma parte vazia"];
  if (path === "factory.yaml") return null;
  if (/^(skills|environments)(\/|$)/.test(path)) return misplacedFolder(path, paths);
  const extension = path.startsWith("prompts/") ? ".md" : ".yaml";
  if (!path.endsWith(extension)) return [path, `aqui só cabe \`<nome>${extension}\``];
  const name = path.slice(path.indexOf("/") + 1, -extension.length);
  return isName(name) ? null : [path, wrongName];
}

/** Judges the list of a commit, before any content is read. With an error here, nothing else is checked. */
export function checkFiles(listed: readonly ListedFile[]): Diagnostic[] {
  const files = listed.filter(({ path }) => isOfDefinition(path));
  const paths = new Set(files.map(({ path }) => path));
  // One for each folder, no matter how many files it has.
  const places = new Map(
    files.map((file) => misplaced(file, paths)).filter((place) => place !== null),
  );
  const found = [...places].map(([file, why]) => unexpected(file, why));

  if (files.length > limits.files) {
    const message = `A Definição tem ${count(files.length)} arquivos, e o limite é ${count(limits.files)}.`;
    found.push(tooLarge(null, message));
  }
  const bytes = files.reduce((sum, { size }) => sum + size, 0);
  if (bytes > limits.bytes) {
    const message = `A Definição tem ${count(bytes)} bytes, e o limite é 20 MiB (${count(limits.bytes)} bytes).`;
    found.push(tooLarge(null, message));
  }
  for (const { path, size } of files) {
    if (!/^(factory\.yaml$|agents\/|processes\/)/.test(path) || size <= limits.yamlBytes) continue;
    const message = `\`${path}\` tem ${count(size)} bytes, e o limite de um YAML é 1 MiB (${count(limits.yamlBytes)} bytes).`;
    found.push(tooLarge(path, message));
  }
  return inOrder(found);
}
