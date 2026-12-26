import { cp, mkdir, mkdtemp, symlink } from "node:fs/promises";
import { dirname, join } from "node:path";
import type { Check, Context, Outcome } from "../check.ts";
import type { Failure } from "../judge.ts";
import { accuse as accuseWithArchitecture, type Site } from "./architecture.ts";
import { linterOptions } from "./linter.ts";

/**
 * The code of mistakes on purpose, in small modules that do not exist. The path of each file says
 * everything, so a new violation is only a new folder:
 *
 * - `tsc/<code>/<name>/`, `oxlint/<plugin>/<rule>/<name>/` and `architecture/<limit>/<rule>/<name>/`:
 *   the files of a violation, and who has to accuse it;
 * - `allowed/<name>/`: files that nobody may accuse;
 * - `modules/`: what is below all of them. Nobody may accuse it either, so whatever is accused in a
 *   violation comes from its own files.
 *
 * Inside, the paths are those of the repository. Each one is checked alone, in a temporary folder,
 * with the real configuration and the real `src/shared/`.
 */
const folder = "test/architecture/violations/";

type Planted = Site & {
  /** The parts that its own files touch. */
  readonly parts: readonly string[];
};

type Accusation = { readonly rule: string; readonly text: string };

type Piece = {
  /** How many folders the name of a rule takes. */
  readonly ruleDepth: number;
  /** The accusations of each one, in the same order. */
  accuse(
    planted: readonly Planted[],
    context: Context,
  ): Promise<readonly (readonly Accusation[])[]>;
};

const pieces: Readonly<Record<string, Piece>> = {
  tsc: {
    ruleDepth: 1,
    accuse: (planted, context) =>
      Promise.all(planted.map((one) => accuseWithCompiler(one, context))),
  },
  oxlint: {
    ruleDepth: 2,
    accuse: (planted, context) => Promise.all(planted.map((one) => accuseWithLinter(one, context))),
  },
  architecture: {
    ruleDepth: 2,
    async accuse(planted, { programs }) {
      const found = await accuseWithArchitecture(programs, planted);
      return found.map((accusations) =>
        accusations.map(({ file, rule, reason }) => ({ rule, text: `${file}: ${reason}` })),
      );
    },
  },
};

export const plantedViolations: Check = {
  name: "violações plantadas",
  full: true,
  jobs(context) {
    if (!context.selection.checks.plantedViolations) return [];
    const names = plantedNames(context.files);
    const allowed = names.filter((name) => name === "modules" || name.startsWith("allowed/"));
    const violations = names.filter((name) => !allowed.includes(name));
    if (violations.length === 0) {
      const failure = failureOf("", "o conjunto de violações plantadas está vazio");
      return [{ name: folder, run: async () => ({ failures: [failure] }) }];
    }
    // The architecture test looks at all of its own at once. The others start one program for each.
    const together = violations.filter((name) => name.startsWith("architecture/"));
    const alone = violations.filter((name) => !together.includes(name));
    return [
      ...[...alone.map((name) => [name]), together]
        .filter((group) => group.length > 0)
        .map((group) => ({
          name: `violações: ${group.length > 1 ? "architecture" : group[0]}`,
          run: () => checkViolations(group, context),
        })),
      ...allowed.map((name) => ({
        name: `tem de passar: ${name}`,
        run: () => checkAllowed(name, context),
      })),
    ];
  },
};

/** The folder of each violation, of each allowed case and of the modules below them. */
function plantedNames(files: readonly string[]): readonly string[] {
  const names = files
    .filter((file) => file.startsWith(folder))
    .map((file) => {
      const path = file.slice(folder.length).split("/");
      const [kind = ""] = path;
      const depth = kind === "modules" ? 0 : 1 + (pieces[kind]?.ruleDepth ?? 0);
      return path.slice(0, depth + 1).join("/");
    });
  return [...new Set(names)];
}

/** All of the same piece. */
async function checkViolations(names: readonly string[], context: Context): Promise<Outcome> {
  const [kind = ""] = names[0]?.split("/") ?? [];
  const piece = pieces[kind];
  if (!piece)
    return { failures: names.map((name) => failureOf(name, `nenhuma peça se chama ${kind}`)) };
  const planted = await Promise.all(names.map((name) => plant(name, context)));
  const found = await piece.accuse(planted, context);
  const failures = names.flatMap((name, index) => {
    const rule = name
      .split("/")
      .slice(1, 1 + piece.ruleDepth)
      .join("/");
    const accusations = found[index] ?? [];
    if (accusations.some((accusation) => accusation.rule === rule)) return [];
    const others = accusations.map((other) => `\n${other.rule}: ${other.text}`).join("");
    return failureOf(name, `${kind} não acusou ${rule}. O que acusou:${others || " nada"}`);
  });
  return { failures };
}

async function checkAllowed(name: string, context: Context): Promise<Outcome> {
  const planted = await plant(name, context);
  const failures: Failure[] = [];
  // One piece at a time: this job has one CPU.
  for (const [kind, piece] of Object.entries(pieces)) {
    for (const { rule, text } of (await piece.accuse([planted], context)).flat()) {
      failures.push(failureOf(name, `tem de passar, e ${kind} acusou ${rule}: ${text}`));
    }
  }
  return { failures };
}

function failureOf(name: string, reason: string): Failure {
  return { where: `${folder}${name}`, reason };
}

/** The later files go over the earlier ones: the modules, the real `src/shared/` and its own. */
async function plant(name: string, { root, files, programs }: Context): Promise<Planted> {
  const site = await mkdtemp(join(programs.folder, "violation-"));
  for (const file of ["package.json", ".oxlintrc.json", "tsconfig.base.json"]) {
    await cp(join(root, file), join(site, file));
  }
  await symlink(join(root, "node_modules"), join(site, "node_modules"));
  /** The files that start with `from + path`, without the `from`. */
  const copy = async (from: string, path = "") => {
    const copied = files
      .filter((file) => file.startsWith(`${from}${path}`))
      .map((file) => file.slice(from.length));
    for (const file of copied) {
      await mkdir(dirname(join(site, file)), { recursive: true });
      await cp(join(root, from, file), join(site, file));
    }
    return copied;
  };
  const modules = await copy(`${folder}modules/`);
  const shared = await copy("", "src/shared/");
  const own = await copy(`${folder}${name}/`);
  const all = [...new Set([...modules, ...shared, ...own])];
  const parts = new Set(own.flatMap((file) => /^src\/[^/]+(?=\/)/.exec(file)?.[0] ?? []));
  return {
    root: site,
    files: all,
    parts: [...parts].filter((part) => all.includes(`${part}/tsconfig.json`)),
  };
}

async function accuseWithCompiler({ root, parts }: Planted, { programs }: Context) {
  const accusations: Accusation[] = [];
  for (const part of parts) {
    const tool = join(root, "node_modules/.bin/tsc");
    const args = ["-p", part, "--pretty", "false"];
    const { exitCode, stdout, stderr } = await programs.run(tool, args, { cwd: root });
    const found = [...stdout.matchAll(/^.*\berror (TS\d+): .*$/gm)];
    if (exitCode !== 0 && found.length === 0) throw new Error(`tsc: ${stdout}${stderr}`);
    accusations.push(...found.map(([text, rule = ""]) => ({ rule, text })));
  }
  return accusations;
}

/** Only the fields that matter here. A syntax error has no code. */
type Diagnostic = { readonly message: string; readonly code?: string; readonly filename: string };

async function accuseWithLinter({ root, files }: Planted, { programs }: Context) {
  const folders = new Set(files.flatMap((file) => /^[^/]+(?=\/)/.exec(file)?.[0] ?? []));
  const tool = join(root, "node_modules/.bin/oxlint");
  const args = [...linterOptions, "--format=json", ...folders];
  const { stdout } = await programs.run(tool, args, { cwd: root });
  const { diagnostics }: { diagnostics: readonly Diagnostic[] } = JSON.parse(stdout);
  return diagnostics.map(({ message, code = "", filename }) => ({
    // `eslint(no-undef)` in the output is `eslint/no-undef` in the configuration.
    rule: code.replace(/\((.*)\)$/, "/$1"),
    text: `${filename}: ${message}`,
  }));
}
