import type { z } from "zod";
import type { Diagnostic, DiagnosticCode, Finding, Named } from "../api/types.ts";
import { type Capabilities, futureCapabilities, futureIn } from "../domain/capabilities.ts";
import type { Content } from "../domain/content.ts";
import { errorIn, inOrder, isInside, pathOf } from "../domain/diagnostic.ts";
import { isName } from "../domain/names.ts";
import * as factorySchemas from "./factory-schemas.ts";
import * as fileSchemas from "./file-schemas.ts";
import { locate } from "./places.ts";
import { type Block, isMap, nameFix } from "./schema-parts.ts";
import { type Place, readHeader, readYaml, type Yaml } from "./yaml.ts";

/** Every file of the Definition, by its path. */
export type Files = ReadonlyMap<string, Uint8Array>;

export type Reading = {
  /** null: without a `factory.yaml` that this Release reads, nothing else was read. */
  readonly content: Content | null;
  readonly diagnostics: readonly Diagnostic[];
  /** Finds in the files what someone else found in the content. */
  readonly locate: (finding: Finding) => Diagnostic;
};

type Issue = z.core.$ZodIssue;
type Located = { readonly finding: Finding; readonly at: keyof Place };

const isMissing = (value: unknown, path: readonly PropertyKey[]) =>
  path.reduce<unknown>((parent, part) => (parent as Named<unknown>)[String(part)], value) ===
  undefined;

const unknownField = (path: string, fix: string): Located => ({
  finding: errorIn("unknown-field", path, `\`${path}\` não existe aqui.`, fix),
  at: "key",
});

/** What the schema refuses in `value`, which is at `parent`. */
function faultsOf(issue: Issue, value: unknown, parent: string): Located[] {
  const path = issue.path.reduce<string>(pathOf, parent);
  const { message: fix } = issue;
  if (issue.code === "unrecognized_keys") {
    return issue.keys.map((key) => unknownField(pathOf(path, key), fix));
  }
  if (isMissing(value, issue.path)) {
    const name = path.slice(path.lastIndexOf(".") + 1);
    const missing = errorIn(
      "missing-field",
      path,
      `Falta \`${path}\`.`,
      `Acrescente \`${name}\`. ${fix}`,
    );
    return [{ finding: missing, at: "value" }];
  }
  const params = issue.code === "custom" ? issue.params : undefined;
  const code: DiagnosticCode = params?.["code"] ?? "invalid-value";
  const finding = errorIn(code, path, `\`${path}\` não aceita este valor.`, fix);
  return [{ finding, at: "value" }];
}

const pick = (block: Block, keys: readonly string[]): Block =>
  Object.fromEntries(Object.entries(block).filter(([key]) => keys.includes(key)));

/** What the files say, and every error in the form of each one. The list of files was already accepted by `checkFiles`. */
export function readDefinition(
  files: Files,
  capabilities: Capabilities = futureCapabilities,
): Reading {
  const places = new Map<string, Place>();
  const diagnostics: Diagnostic[] = [];
  const broken = new Set<string>();
  /** Where nothing else is checked. */
  const refused: string[] = [];

  const report = ({ finding, at }: Located) => diagnostics.push(locate(finding, places, at));
  const reading = (content: Content | null): Reading => ({
    content,
    diagnostics: inOrder(diagnostics),
    locate: (finding) => locate(finding, places),
  });

  function readFile(file: string, path: string, yaml: Yaml): unknown {
    if (yaml.kind === "read") {
      for (const [at, place] of yaml.places) places.set(at, place);
      return yaml.value;
    }
    broken.add(path);
    for (const { why, line, column } of yaml.problems) {
      const finding = errorIn("invalid-yaml", null, why, "Corrija o arquivo.");
      diagnostics.push({ ...finding, file, line, column });
    }
    return undefined;
  }

  function refuseFuture(place: string, path: string, value: unknown): void {
    for (const refusal of futureIn({ place, path, value }, capabilities)) {
      refused.push(refusal.refused);
      report(refusal);
    }
  }

  /** What the schema reads in the component at `path`. Without an answer, it is broken. */
  function parse<T>(schema: z.ZodType<T>, value: unknown, path: string): T | undefined {
    const { data, error } = schema.safeParse(value);
    // What is of a later Release may have the right form.
    if (!error && !refused.some((inner) => isInside(inner, path))) return data;
    broken.add(path);
    (error?.issues ?? [])
      .flatMap((issue) => faultsOf(issue, value, path))
      .filter(({ finding }) => !refused.some((parent) => isInside(finding.path!, parent)))
      .forEach(report);
    return undefined;
  }

  /** A block of components of the `factory.yaml`, each one checked by itself. */
  function parseGroup<T>(group: string, block: unknown, schema: (name: string) => z.ZodType<T>) {
    const sound: Record<string, T> = {};
    if (!isMap(block)) {
      broken.add(group);
      return sound;
    }
    for (const [name, value] of Object.entries(block)) {
      const path = pathOf(group, name);
      if (isName(name)) {
        const data = parse(schema(name), value, path);
        if (data !== undefined) sound[name] = data;
        continue;
      }
      broken.add(path);
      const message = `\`${path}\` não é um nome que a Definição aceita.`;
      report({ finding: errorIn("invalid-value", path, message, nameFix), at: "key" });
    }
    return sound;
  }

  /** The same, with what its defaults give. A default that someone takes is checked there, and one that nobody takes, by itself. */
  function parseHeirs<T>(
    root: Block,
    kind: "target" | "source",
    defaultsSchema: z.ZodObject,
    schema: z.ZodType<T>,
  ): Named<T> {
    const [group, defaultsPath] = [`${kind}s`, `${kind}Defaults`];
    const { [group]: block, [defaultsPath]: defaults = {} } = root;
    const given = isMap(defaults) ? defaults : {};
    const left = { ...given };
    const resolved = Object.entries(isMap(block) ? block : {}).map(([name, heir]) => {
      if (!isMap(heir)) return [name, heir];
      const taken = Object.keys(defaultsSchema.shape).filter(
        (field) => !Object.hasOwn(heir, field),
      );
      for (const field of taken) delete left[field];
      // Nobody knows what a default that is not a block would give.
      if (!isMap(defaults)) refused.push(...taken.map((field) => `${group}.${name}.${field}`));
      return [name, { ...pick(given, taken), ...heir }];
    });
    parse(defaultsSchema, left, defaultsPath);
    return parseGroup(group, isMap(block) ? Object.fromEntries(resolved) : block, () => schema);
  }

  /** The files of a folder, as `agents/`, by the name of each one. */
  function parseFolder<T>(folder: "agents" | "processes", schema: z.ZodType<T>): Named<T> {
    const sound: Record<string, T> = {};
    for (const [file, bytes] of files) {
      if (!file.startsWith(`${folder}/`)) continue;
      const path = file.slice(0, -".yaml".length);
      const value = readFile(file, path, readYaml(bytes, path));
      if (value === undefined) continue;
      refuseFuture(folder, path, value);
      const data = parse(schema, value, path);
      if (data !== undefined) sound[path.slice(folder.length + 1)] = data;
    }
    return sound;
  }

  /** The name of each folder inside another. */
  const foldersIn = (folder: string) => [
    ...new Set(
      [...files.keys()]
        .filter((file) => file.startsWith(`${folder}/`))
        .map((file) => file.split("/")[1]!),
    ),
  ];

  function hasHeader(name: string): boolean {
    const path = `skills/${name}`;
    const file = `${path}/SKILL.md`;
    const value = readFile(file, path, readHeader(files.get(file)!, path));
    if (broken.has(path)) return false;
    return parse(fileSchemas.skill(name), isMap(value) ? value : {}, path) !== undefined;
  }

  const factoryFile = files.get("factory.yaml");
  const root = factoryFile && readFile("factory.yaml", "", readYaml(factoryFile, ""));
  if (broken.size > 0) return reading(null);
  const version = isMap(root) ? root["version"] : undefined;
  if (!isMap(root) || version !== 1) {
    let message = "Esta Release só lê a versão 1 da linguagem.";
    if (version === undefined) message = "Falta a versão da linguagem.";
    if (!factoryFile) message = "Falta o `factory.yaml`, na raiz do repositório.";
    const fix = "Use `version: 1`, em `factory.yaml`.";
    report({ finding: errorIn("unsupported-version", "version", message, fix), at: "value" });
    return reading(null);
  }

  refuseFuture("factory", "", root);
  parse(factorySchemas.factory, root, "");
  const { profiles, mcpServers = {} } = root;
  const decoder = new TextDecoder();
  return reading({
    profiles: parseGroup("profiles", profiles, factorySchemas.profile),
    mcpServers: parseGroup("mcpServers", mcpServers, () => factorySchemas.mcpServer),
    targets: parseHeirs(root, "target", factorySchemas.targetDefaults, factorySchemas.target),
    sources: parseHeirs(root, "source", factorySchemas.sourceDefaults, factorySchemas.source),
    agents: parseFolder("agents", fileSchemas.agent),
    processes: parseFolder("processes", fileSchemas.process),
    prompts: Object.fromEntries(
      [...files]
        .filter(([file]) => file.startsWith("prompts/"))
        .map(([file, bytes]) => [
          file.slice("prompts/".length, -".md".length),
          decoder.decode(bytes),
        ]),
    ),
    skills: foldersIn("skills").filter(hasHeader),
    environments: foldersIn("environments"),
    broken,
  });
}
