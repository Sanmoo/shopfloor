import { cpSync, mkdirSync, mkdtempSync, mkdtempDisposableSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { API } from "typescript/sync";
import { report, type Failure } from "@factory/validation/failures";
import { onePerCpu } from "@factory/validation/pool";
import { plantedFiles, repositoryFiles } from "@factory/validation/repository";
import { runProgram } from "@factory/validation/run-program";
import { linkParts } from "@factory/validation/temporary-repository";
import { accusations as accusationsOf } from "./limits.ts";
import { readTree } from "./tree.ts";

/**
 * The code of mistakes on purpose, in small parts that do not exist. The path of each file says
 * everything, so a new violation is only a new folder:
 *
 * - `tsc/<code>/<name>/`, `oxlint/<plugin>/<rule>/<name>/` and `architecture/<limit>/<rule>/<name>/`:
 *   the files of a violation, and who has to accuse it;
 * - `allowed/<name>/`: files that nobody may accuse;
 * - `allowed-by-<piece>/<name>/`: files that only this piece checks, and may not accuse. For code that
 *   imports a package that is not installed;
 * - `modules/`: what is below all of them. Nobody may accuse it either, so whatever is accused in a
 *   violation comes from its own files.
 *
 * Inside, the paths are those of the repository. Each one is checked in a temporary folder, with the
 * real configuration and the real `packages/shared/`. The ones of the linter whose files are not the
 * same share a folder: a new one should have a file name that no other has.
 */
const folder = "test/architecture/violations/";

type Planted = {
  readonly root: string;
  /** By paths from `root`. */
  readonly files: readonly string[];
  /** Its files, without what is below it. */
  readonly own: readonly string[];
};

type Accusation = { readonly rule: string; readonly text: string };

type Piece = {
  /** How many folders the name of a rule takes. */
  readonly ruleDepth: number;
  /** The accusations of each one, in the same order. */
  accuse(planted: readonly Planted[]): Promise<readonly (readonly Accusation[])[]>;
};

const pieces: Readonly<Record<string, Piece>> = {
  tsc: { ruleDepth: 1, accuse: (planted) => onePerCpu(planted, accuseWithCompiler) },
  oxlint: { ruleDepth: 2, accuse: accuseTogetherWithLinter },
  architecture: { ruleDepth: 2, accuse: accuseWithArchitecture },
};

/** Where a violation is not accused by its piece with its rule, or where what is allowed is accused. */
export async function checkPlanted(root: string): Promise<readonly Failure[]> {
  const planted = plantedFiles(root);
  const names = plantedNames(planted);
  const allowed = names.filter((name) => /^(modules|allowed(-by-[^/]+)?)(\/|$)/.test(name));
  const violations = names.filter((name) => !allowed.includes(name));
  if (violations.length === 0) {
    return [failureOf("", "o conjunto de violações plantadas está vazio")];
  }
  using sites = mkdtempDisposableSync(join(tmpdir(), "violations-"));
  const plantHere = (name: string) => plant(name, { root, planted, sites: sites.path });
  const groups = Object.entries(Object.groupBy(violations, (name) => name.split("/")[0] ?? ""));
  const failures = await Promise.all([
    ...groups.map(([kind, group = []]) => checkViolations(kind, group, group.map(plantHere))),
    onePerCpu(allowed, (name) => checkAllowed(name, plantHere(name))),
  ]);
  return failures.flat(2);
}

/** The folder of each violation, of each allowed case and of the modules below them. */
function plantedNames(files: readonly string[]): readonly string[] {
  const names = files.map((file) => {
    const path = file.slice(folder.length).split("/");
    const [kind = ""] = path;
    const depth = kind === "modules" ? 0 : 1 + (pieces[kind]?.ruleDepth ?? 0);
    return path.slice(0, depth + 1).join("/");
  });
  return [...new Set(names)];
}

async function checkViolations(
  kind: string,
  names: readonly string[],
  planted: readonly Planted[],
): Promise<readonly Failure[]> {
  const piece = pieces[kind];
  if (!piece) return names.map((name) => failureOf(name, `nenhuma peça se chama ${kind}`));
  const found = await piece.accuse(planted);
  return names.flatMap((name, index) => {
    const rule = name
      .split("/")
      .slice(1, 1 + piece.ruleDepth)
      .join("/");
    const accusations = found[index] ?? [];
    if (accusations.some((accusation) => accusation.rule === rule)) return [];
    const others = accusations.map((other) => `\n${other.rule}: ${other.text}`).join("");
    return failureOf(name, `${kind} não acusou ${rule}. O que acusou:${others || " nada"}`);
  });
}

async function checkAllowed(name: string, planted: Planted): Promise<readonly Failure[]> {
  const failures: Failure[] = [];
  for (const [kind, piece] of Object.entries(pieces)) {
    if (name.startsWith("allowed-by-") && !name.startsWith(`allowed-by-${kind}/`)) continue;
    for (const { rule, text } of (await piece.accuse([planted])).flat()) {
      failures.push(failureOf(name, `tem de passar, e ${kind} acusou ${rule}: ${text}`));
    }
  }
  return failures;
}

function failureOf(name: string, reason: string): Failure {
  return { where: `${folder}${name}`, reason };
}

type Source = {
  readonly root: string;
  readonly planted: readonly string[];
  readonly sites: string;
};

/** The later files go over the earlier ones: the modules, the real `packages/shared/` and its own. */
function plant(name: string, { root, planted, sites }: Source): Planted {
  const site = mkdtempSync(join(sites, "site-"));
  for (const file of [".gitignore", "package.json", ".oxlintrc.json", "tsconfig.base.json"]) {
    cpSync(join(root, file), join(site, file));
  }
  symlinkSync(join(root, "node_modules"), join(site, "node_modules"));
  /** The files that start with `from + path`, without the `from`. */
  const copy = (files: readonly string[], from: string, path = "") =>
    files
      .filter((file) => file.startsWith(`${from}${path}`))
      .map((file) => {
        const target = file.slice(from.length);
        mkdirSync(dirname(join(site, target)), { recursive: true });
        cpSync(join(root, file), join(site, target));
        return target;
      });
  const modules = copy(planted, `${folder}modules/`);
  const shared = copy(repositoryFiles(root), "", "packages/shared/");
  const own = copy(planted, `${folder}${name}/`);
  linkParts(site);
  return { root: site, files: [...new Set([...modules, ...shared, ...own])], own };
}

async function accuseWithArchitecture(planted: readonly Planted[]) {
  using api = new API();
  return planted.map(({ root, files }) =>
    accusationsOf(readTree(api, root, files)).map(({ file, rule, reason }) => ({
      rule,
      text: `${file}: ${reason}`,
    })),
  );
}

/** Of the parts that its own files touch. */
async function accuseWithCompiler({ root, files, own }: Planted) {
  const parts = new Set(own.flatMap((file) => /^packages\/[^/]+(?=\/)/.exec(file)?.[0] ?? []));
  const accusations: Accusation[] = [];
  for (const part of parts) {
    if (!files.includes(`${part}/tsconfig.json`)) continue;
    const tool = join(root, "node_modules/.bin/tsc");
    const args = ["-p", part, "--pretty", "false"];
    const { exitCode, stdout, stderr } = await runProgram(tool, args, { cwd: root });
    const found = [...stdout.matchAll(/^.*\berror (TS\d+): .*$/gm)];
    if (exitCode !== 0 && found.length === 0) throw new Error(`tsc: ${stdout}${stderr}`);
    accusations.push(...found.map(([text, rule = ""]) => ({ rule, text })));
  }
  return accusations;
}

/** Only the fields that matter here. A syntax error has no code. */
type Diagnostic = { readonly message: string; readonly code?: string; readonly filename: string };

/** Most of the time of the linter is its start, so one process sees every one that fits together. */
async function accuseTogetherWithLinter(planted: readonly Planted[]) {
  const groups: Planted[][] = [];
  for (const one of planted) {
    const group = groups.find((others) => others.every((other) => !overlap(one, other)));
    if (group) group.push(one);
    else groups.push([one]);
  }
  const found = new Map<Planted, readonly Accusation[]>();
  for (const group of groups) {
    const [{ root }] = group as [Planted];
    for (const one of group.slice(1)) {
      for (const file of one.own) {
        mkdirSync(dirname(join(root, file)), { recursive: true });
        cpSync(join(one.root, file), join(root, file));
      }
    }
    const files = group.flatMap((one) => one.files);
    const accusations = await accuseWithLinter(root, files);
    for (const one of group) {
      const others = new Set(group.flatMap((other) => (other === one ? [] : other.own)));
      found.set(
        one,
        accusations.filter(({ file }) => !others.has(file)),
      );
    }
  }
  return planted.map((one) => found.get(one) ?? []);
}

/** One of them has a file that is also in the other, be it of its own or below it. */
function overlap(one: Planted, other: Planted): boolean {
  return (
    one.own.some((file) => other.files.includes(file)) ||
    other.own.some((file) => one.files.includes(file))
  );
}

async function accuseWithLinter(root: string, files: readonly string[]) {
  const folders = new Set(files.flatMap((file) => /^[^/]+(?=\/)/.exec(file)?.[0] ?? []));
  const tool = join(root, "node_modules/.bin/oxlint");
  const args = ["--disable-nested-config", "--type-aware", "--format=json", ...folders];
  const { stdout, stderr } = await runProgram(tool, args, { cwd: root });
  // With a wrong configuration, it says so in plain text.
  if (!stdout.trimStart().startsWith("{")) throw new Error(`oxlint: ${stdout}${stderr}`);
  const { diagnostics }: { diagnostics: readonly Diagnostic[] } = JSON.parse(stdout);
  return diagnostics.map(({ message, code = "", filename }) => ({
    // `eslint(no-undef)` in the output is `eslint/no-undef` in the configuration.
    rule: code.replace(/\((.*)\)$/, "/$1"),
    file: filename,
    text: `${filename}: ${message}`,
  }));
}

if (import.meta.main) report(await checkPlanted(join(import.meta.dirname, "../..")));
