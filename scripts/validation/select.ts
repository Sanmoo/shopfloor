import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, posix } from "node:path";
import { changedFiles } from "./changed-files.ts";

/** `file` is the changed file that reached the part, or null when no file did: see `Everything`. */
export type Reached = { readonly part: string; readonly file: string | null };

/** From the narrowest to the widest. */
const classes = ["internal", "contract", "cross-cutting"] as const;
export type ChangeClass = (typeof classes)[number];

/** Why everything runs. */
export type Everything =
  | {
      readonly reason: "base not found" | "no common history" | "no difference" | "full validation";
    }
  | { readonly reason: "file"; readonly file: string };

export type Selection = {
  /**
   * When it is not null, the types and the linter of `scripts/`, `acceptance/` and
   * `test/architecture/` also run. They are not parts, so `typesAndLint` does not bring them.
   */
  readonly everything: Everything | null;
  readonly changedFiles: readonly string[];
  /** The parts with a changed file, the assembly included. Documentation does not count. */
  readonly changedParts: readonly string[];
  /** The assembly included. */
  readonly typesAndLint: readonly Reached[];
  /** Without the assembly, whose tests are in `assemblyTests`. */
  readonly tests: readonly Reached[];
  readonly assemblyTests: {
    readonly suite: "none" | "main" | "all";
    /** The files that run besides the suite. With `all`, only those of `test/full/`, which it leaves out. */
    readonly files: readonly string[];
  };
  readonly checks: {
    readonly architecture: boolean;
    readonly plantedViolations: boolean;
    /** The tests of `scripts/` and of `test/architecture/`. */
    readonly tooling: boolean;
    readonly go: boolean;
    /** The parts whose `test/full/` runs. */
    readonly full: readonly string[];
  };
  /** Null when only documentation changed. */
  readonly class: { readonly name: ChangeClass; readonly file: string | null } | null;
};

type Rule = {
  readonly files: RegExp;
  readonly tests?: "owner" | "owner and listers";
  readonly assembly?: "main" | "all" | "this file";
  readonly class?: ChangeClass;
  readonly check?: "plantedViolations" | "go" | "full";
};

const documentation = /^(docs\/|[^/]+\.md$|src\/[^/]+\/(GLOSSARY|AGENTS)\.md$)/;
const assemblyTest = /^src\/assembly\/test\/.*\.(test\.ts|feature)$/;
const modelDefinition = /^model-definition\//;

/** Whether it is in the `test/full/` of a part, which a change runs only when it alters something there. */
export function isOnlyForFull(file: string): boolean {
  return /^src\/[^/]+\/test\/full\//.test(file);
}

/**
 * For the files of a part. The first rule that matches is the only one that counts. The types and
 * the linter need no column: they always run for the part, for who lists the file and for the assembly.
 */
const partRules: readonly Rule[] = [
  { files: assemblyTest, assembly: "this file" },
  { files: /^src\/assembly\//, assembly: "all", class: "cross-cutting" },
  {
    files: /^src\/shared\/[^/]+\//,
    tests: "owner and listers",
    assembly: "all",
    class: "cross-cutting",
    check: "plantedViolations",
  },
  { files: /^src\/shared\//, tests: "owner", class: "internal", check: "plantedViolations" },
  { files: /^src\/[^/]+\/api\//, tests: "owner", assembly: "main", class: "contract" },
  {
    files: /^src\/[^/]+\/api-test\//,
    tests: "owner and listers",
    assembly: "main",
    class: "contract",
  },
  { files: /^src\/[^/]+\/test\/doubles\//, tests: "owner", assembly: "main", class: "contract" },
  { files: /^src\/[^/]+\/test\/full\//, tests: "owner", class: "internal", check: "full" },
  {
    files: /^src\/resources\/adapters\/sandbox-program\//,
    tests: "owner",
    class: "internal",
    check: "go",
  },
  { files: /^/, tests: "owner", class: "internal" },
];

/** The guides that a test reads. */
const guideTests: Readonly<Record<string, string>> = {
  "docs/guides/installation.md": "src/assembly/test/installation-guide.test.ts",
};

/** What one changed file asks for. Several add up. */
type Effect = {
  readonly file: string | null;
  readonly everything?: true;
  readonly changedPart?: string;
  readonly typesAndLint?: readonly string[];
  readonly tests?: readonly string[];
  readonly suite?: "main" | "all";
  readonly assemblyFile?: string;
  readonly checks?: readonly ("architecture" | "tooling" | NonNullable<Rule["check"]>)[];
  readonly class?: ChangeClass | undefined;
};

type Part = { readonly name: string; readonly listed: readonly string[] };

/** `root` is the root of the repository. Nothing is fetched: the base is what the repository already has. */
export function selectParts(base: string, root: string): Selection {
  const parts = readParts(root);
  const difference = changedFiles(base, root);
  if (difference.kind === "unknown") {
    return addUp([wholeEffect(null, parts)], [], { reason: difference.reason }, root);
  }
  const { files } = difference;
  if (files.length === 0) {
    return addUp([wholeEffect(null, parts)], [], { reason: "no difference" }, root);
  }
  const effects = files.map((file) => effectOf(file, parts));
  const file = effects.find((effect) => effect.everything)?.file;
  return addUp(effects, files, file ? { reason: "file", file } : null, root);
}

/** What the full validation runs. It compares nothing, so it needs no base. */
export function selectEverything(root: string): Selection {
  const parts = readParts(root);
  const selection = addUp([wholeEffect(null, parts)], [], { reason: "full validation" }, root);
  const checks = { ...selection.checks, full: parts.map(({ name }) => name) };
  return { ...selection, checks };
}

/** Of `files`, the ones of the part and the ones that its permission list allows. */
export function filesAllowedTo(
  part: string,
  files: readonly string[],
  root: string,
): readonly string[] {
  const listed = readPermissionList(root, part);
  return files.filter((file) => listed.some((path) => covers(path, file)));
}

/** What the quick cycle runs: the parts with a changed file, and the changed tests of the assembly. */
export function narrowToChangedParts(selection: Selection, root: string): Selection {
  const { changedFiles: files, changedParts } = selection;
  const parts = changedParts.map((part) => ({
    part,
    file: files.find((file) => isCodeOf(part, file)) ?? null,
  }));
  return {
    ...selection,
    everything: null,
    typesAndLint: parts,
    tests: parts.filter(({ part }) => part !== "assembly"),
    assemblyTests: {
      suite: "none",
      files: files.filter((file) => assemblyTest.test(file) && existsSync(join(root, file))),
    },
    checks: { architecture: false, plantedViolations: false, tooling: false, go: false, full: [] },
  };
}

/** The changed files that belong to no part. Documentation is always one of them. */
export function filesOutsideParts({ changedFiles: files, changedParts }: Selection) {
  return files.filter((file) => !changedParts.some((part) => isCodeOf(part, file)));
}

function isCodeOf(part: string, file: string): boolean {
  return file.startsWith(`src/${part}/`) && !documentation.test(file);
}

/** The file that reached the assembly. It may reach only its tests, and then it is out of `typesAndLint`. */
export function assemblyReachedBy({ typesAndLint, changedFiles: files }: Selection) {
  const reached = typesAndLint.find(({ part }) => part === "assembly");
  if (reached) return reached.file;
  return files.find((file) => file in guideTests || modelDefinition.test(file)) ?? null;
}

/** A folder of `src/` without a permission list is not a part: a change there is one in an unknown folder. */
function readParts(root: string): readonly Part[] {
  const source = join(root, "src");
  if (!existsSync(source)) return [];
  return readdirSync(source)
    .filter((name) => existsSync(join(source, name, "tsconfig.json")))
    .map((name) => ({ name, listed: readPermissionList(root, name) }));
}

/** The listed paths, from the root of the repository. */
function readPermissionList(root: string, part: string): readonly string[] {
  const file = `src/${part}/tsconfig.json`;
  let list: unknown;
  try {
    list = JSON.parse(readFileSync(join(root, file), "utf8"));
  } catch (cause) {
    throw new Error(`não consegui ler a lista de permissões ${file}: ${String(cause)}`, { cause });
  }
  const include = typeof list === "object" && list && "include" in list ? list.include : null;
  if (!Array.isArray(include) || !include.every((entry) => typeof entry === "string")) {
    throw new Error(`a lista de permissões ${file} não tem um "include" só com textos`);
  }
  return include.map((entry) => posix.resolve("/src", part, entry).slice(1));
}

function effectOf(file: string, parts: readonly Part[]): Effect {
  if (documentation.test(file)) {
    const assemblyFile = guideTests[file];
    return assemblyFile ? { file, assemblyFile } : { file };
  }
  if (modelDefinition.test(file)) {
    return { file, suite: "all", checks: ["architecture"], class: "cross-cutting" };
  }
  const owner = parts.find(({ name }) => file.startsWith(`src/${name}/`))?.name;
  const rule = partRules.find(({ files }) => files.test(file));
  if (!owner || !rule) return wholeEffect(file, parts);
  return partEffect(file, owner, rule, parts);
}

function partEffect(file: string, owner: string, rule: Rule, parts: readonly Part[]): Effect {
  // The types of the assembly run on every change of `src/`: only it notices a `module.ts` that changed shape.
  const always = [owner, "assembly"];
  const reached = parts
    .filter(
      ({ name, listed }) => always.includes(name) || listed.some((path) => covers(path, file)),
    )
    .map(({ name }) => name);
  const testsOf = {
    none: [],
    owner: [owner],
    "owner and listers": reached.filter((name) => name !== "assembly"),
  };
  return {
    file,
    changedPart: owner,
    typesAndLint: reached,
    tests: testsOf[rule.tests ?? "none"],
    ...(rule.assembly === "this file" ? { assemblyFile: file } : {}),
    ...(rule.assembly === "main" || rule.assembly === "all" ? { suite: rule.assembly } : {}),
    checks: rule.check ? ["architecture", rule.check] : ["architecture"],
    class: rule.class,
  };
}

function covers(path: string, file: string): boolean {
  return file === path || file.startsWith(`${path}/`);
}

function wholeEffect(file: string | null, parts: readonly Part[]): Effect {
  const names = parts.map(({ name }) => name);
  return {
    file,
    everything: true,
    typesAndLint: names,
    tests: names.filter((name) => name !== "assembly"),
    suite: "all",
    checks: ["architecture", "plantedViolations", "tooling", "go"],
    class: "cross-cutting",
  };
}

function addUp(
  effects: readonly Effect[],
  files: readonly string[],
  everything: Everything | null,
  root: string,
): Selection {
  const checks = new Set(effects.flatMap((effect) => effect.checks ?? []));
  const suites = new Set(effects.map((effect) => effect.suite));
  const suite = suites.has("all") ? "all" : suites.has("main") ? "main" : "none";
  const assemblyFiles = effects
    .flatMap((effect) => effect.assemblyFile ?? [])
    .filter((file) => existsSync(join(root, file)) && (suite !== "all" || isOnlyForFull(file)));
  return {
    everything,
    changedFiles: files,
    changedParts: unique(effects.flatMap((effect) => effect.changedPart ?? [])),
    typesAndLint: reachedParts(effects, "typesAndLint"),
    tests: reachedParts(effects, "tests"),
    assemblyTests: { suite, files: unique(assemblyFiles) },
    checks: {
      architecture: checks.has("architecture"),
      plantedViolations: checks.has("plantedViolations"),
      tooling: checks.has("tooling"),
      go: checks.has("go"),
      full: unique(
        effects.flatMap(({ checks: own, changedPart }) =>
          own?.includes("full") && changedPart ? changedPart : [],
        ),
      ),
    },
    class: widestClass(effects),
  };
}

/** Each part once, with the first file that reached it. */
function reachedParts(
  effects: readonly Effect[],
  set: "typesAndLint" | "tests",
): readonly Reached[] {
  const files = new Map<string, string | null>();
  for (const effect of effects) {
    for (const part of effect[set] ?? []) if (!files.has(part)) files.set(part, effect.file);
  }
  return unique([...files.keys()]).map((part) => ({ part, file: files.get(part) ?? null }));
}

function widestClass(effects: readonly Effect[]): Selection["class"] {
  for (const name of classes.toReversed()) {
    const effect = effects.find((candidate) => candidate.class === name);
    if (effect) return { name, file: effect.file };
  }
  // A test of the assembly has no class of its own. Without another file, the change is cross-cutting.
  const alone = effects.find((effect) => effect.changedPart);
  return alone ? { name: "cross-cutting", file: alone.file } : null;
}

function unique(values: readonly string[]): readonly string[] {
  return [...new Set(values)].toSorted();
}
