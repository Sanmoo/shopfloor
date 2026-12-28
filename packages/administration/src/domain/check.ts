import type { Problem } from "../api/types.ts";
import { manySlots, type Capabilities, type Capability } from "./capabilities.ts";
import { optionalFields } from "./configuration.ts";
import { documentOf, isInside, valuesIn } from "./document.ts";

/** The problems that Administration finds by itself. */
export type OwnCode =
  | "invalid-yaml"
  | "unsupported-version"
  | "belongs-to-definition"
  | "capability-not-in-release"
  | "unknown-field"
  | "missing-field"
  | "invalid-value"
  | "duplicate-name";

/** What the schema refuses. `serves`: what the team may write there. null: nobody knows the key. */
export type Fault = { readonly path: string; readonly serves: string | null };

export type Checked = {
  /** As `documentOf` writes it, also with what was refused. null: nothing in the file was checked. */
  readonly document: string | null;
  /** In order of `path`. */
  readonly problems: readonly Problem[];
  /** The paths of what was refused or not checked, with everything inside. Nobody is shown those values: one may be a credential. */
  readonly refused: readonly string[];
};

const definitionKeys = [
  "profiles",
  "mcpServers",
  "targets",
  "targetDefaults",
  "sources",
  "sourceDefaults",
  "triage",
  "retro",
];

/** The name of a field in the tables above, which is the same in every provider. */
const nameOf = (path: string) => path.replace(/\[\d+\]/g, "[]");

type Found = Problem & { readonly path: string };

function problem<Path extends string | null>(
  code: OwnCode,
  path: Path,
  message: string,
  fix: string,
  line: number | null = null,
): Problem & { readonly path: Path } {
  return { code, path, line, message, fix, affected: [] };
}

/** By `path`. The ones without it, which only another module has, come last. */
export function inOrder(problems: readonly Problem[]): Problem[] {
  const place = ({ path }: Problem) => path ?? "\uffff";
  return problems.toSorted((a, b) => Number(place(a) > place(b)) - Number(place(a) < place(b)));
}

/** `what`: never the text of the file, which may be a credential. */
export function invalidYaml(what: string, line: number): Checked {
  const message = `O arquivo não é um YAML que a Factory aceita: ${what}.`;
  const fix = "Corrija a linha indicada ou, se ela estiver certa, as aspas abertas antes dela.";
  const found = problem("invalid-yaml", null, message, fix, line);
  return { document: null, problems: [found], refused: [] };
}

function ofCapability(path: string, value: unknown, { stage, instead }: Capability): Found {
  const code = "capability-not-in-release";
  if (instead === undefined) {
    const message = `Esta Release ainda não tem \`${path}\`. A chave chega na etapa ${stage}.`;
    return problem(code, path, message, "Retire a chave.");
  }
  const message = `Esta Release ainda não aceita \`${String(value)}\` em \`${path}\`. Ele chega na etapa ${stage}.`;
  return problem(code, path, message, `Use ${instead}.`);
}

function ofFault({ path, serves }: Fault, value: unknown): Found {
  if (serves === null) {
    const message = `A Factory não conhece a chave \`${path}\`.`;
    return problem("unknown-field", path, message, "Corrija o nome ou retire a chave.");
  }
  const isEmpty = value === undefined || value === null || value === "";
  if (isEmpty && !optionalFields.some((field) => path.endsWith(field))) {
    return problem("missing-field", path, `Falta \`${path}\`.`, `Preencha com ${serves}.`);
  }
  const message =
    path === "timeZone" && typeof value === "string" && !isEmpty
      ? `\`${value}\` não é um fuso.`
      : `O valor de \`${path}\` não serve.`;
  return problem("invalid-value", path, message, `Use ${serves}.`);
}

function ofSum(total: number, many: Capability | undefined): Found[] {
  const path = "sandboxProviders";
  if (total === 0) {
    const message = "A soma das capacidades é zero.";
    return [problem("invalid-value", path, message, "Dê capacidade 1 a um Provedor.")];
  }
  if (total === 1 || many === undefined) return [];
  const message = `Esta Release só trabalha com uma Vaga. Mais de uma chega na etapa ${many.stage}.`;
  const fix = "Deixe em 1 a soma das capacidades.";
  return [problem("capability-not-in-release", path, message, fix)];
}

/** The rules between fields, over the `accepted` ones: a field that has a problem is not compared. */
function betweenProviders(
  accepted: readonly [path: string, value: unknown][],
  count: number,
  many: Capability | undefined,
): Found[] {
  const of = (name: string) => accepted.filter(([path]) => nameOf(path) === name);

  const names = of("sandboxProviders[].name");
  const repeated = names
    .filter(([, name], index) => names.findIndex(([, other]) => other === name) < index)
    .map(([path, name]) => {
      const message = `Há mais de um Provedor de Sandbox com o nome \`${String(name)}\`.`;
      return problem("duplicate-name", path, message, "Dê um nome diferente a cada um.");
    });

  const capacities = of("sandboxProviders[].capacity");
  if (count === 0 || capacities.length < count) return repeated;
  const total = capacities.reduce((sum, [, capacity]) => sum + Number(capacity), 0);
  return [...repeated, ...ofSum(total, many)];
}

/** `value`: all that the file says. `faults`: what the schema refuses in it. */
export function check(
  value: unknown,
  faults: readonly Fault[],
  capabilities: Capabilities,
): Checked {
  const values = new Map(valuesIn(value));
  if (values.get("version") !== 1) {
    const message = "Esta Release lê a versão 1 do `config.yaml`.";
    const fix = "Escreva `version: 1` e confira as chaves no guia de instalação.";
    const found = problem("unsupported-version", "version", message, fix);
    return { document: null, problems: [found], refused: [] };
  }

  const problems: Found[] = [];
  const refused: string[] = [];
  // Only the first problem of each field, and none of what is inside it.
  const refuse = (found: Found) => {
    if (isInside(found.path, refused)) return;
    problems.push(found);
    // What the other fields of a provider mean depends on its type.
    refused.push(found.path.replace(/(?<=^sandboxProviders\[\d+\])\.type$/, ""));
  };

  const future = new Map<string, Capability>(Object.entries(capabilities));
  for (const [path, item] of values) {
    if (definitionKeys.includes(path)) {
      const message = `\`${path}\` é da Definição, e não da Configuração.`;
      const fix = "Leve a chave para o `factory.yaml` do repositório da Definição.";
      refuse(problem("belongs-to-definition", path, message, fix));
    }
    const capability =
      future.get(nameOf(path)) ??
      (typeof item === "string" ? future.get(`${nameOf(path)}: ${item}`) : undefined);
    if (capability) refuse(ofCapability(path, item, capability));
  }
  for (const fault of faults) refuse(ofFault(fault, values.get(fault.path)));

  const accepted = [...values].filter(([path]) => !isInside(path, refused));
  const count = [...values.keys()].filter((path) => nameOf(path) === "sandboxProviders[]").length;
  problems.push(...betweenProviders(accepted, count, capabilities[manySlots]));
  return { document: documentOf(value), problems: inOrder(problems), refused };
}
