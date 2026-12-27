import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { report, type Failure } from "./failures.ts";
import { judge } from "./judge.ts";
import {
  ancestorOf,
  changedFiles,
  changedLines,
  repositoryFiles,
  type Lines,
} from "./repository.ts";
import { runTests } from "./run.ts";
import { runStryker, type Mutants } from "./stryker.ts";

/** What to alter in one part, by paths from it. */
export type Target = {
  readonly part: string;
  /** With the lines, as `<path>:<first>-<last>`. */
  readonly mutate: readonly string[];
};

type LinesByFile = ReadonlyMap<string, readonly Lines[]>;

function linesOfChange(base: string, root: string): LinesByFile {
  const ancestor = ancestorOf(base, root);
  const present = changedFiles(ancestor, root).filter(
    (file) => isAltered(file) && existsSync(join(root, file)),
  );
  return new Map(present.map((file) => [file, changedLines(ancestor, root, file)]));
}

function linesOfPart(part: string, root: string): LinesByFile {
  const folder = join(root, "packages", part);
  if (!existsSync(folder)) throw new Error(`a parte não existe: ${part}`);
  const own = repositoryFiles(folder).map((file) => `packages/${part}/${file}`);
  return new Map(own.filter(isAltered).map((file) => [file, [{ first: 1, last: Infinity }]]));
}

const altered = /^packages\/[^/]+\/(src|api-test)\/.*\.ts$/;
const neverAltered = /^packages\/(assembly|[^/]+\/src\/api|shared\/src\/contract-cases)\//;

function isAltered(file: string): boolean {
  return altered.test(file) && !neverAltered.test(file);
}

export function targetsOf(
  { base, part }: { readonly base: string; readonly part?: string | undefined },
  root: string,
): readonly Target[] {
  const linesByFile = part === undefined ? linesOfChange(base, root) : linesOfPart(part, root);
  const patterns = [...linesByFile].flatMap(([file, changed]) => {
    const [, owner = "", ...path] = file.split("/");
    const lines = path[0] === "api-test" ? inStandIn(changed, join(root, file)) : changed;
    return lines.map(({ first, last }) => ({
      part: owner,
      pattern: `${path.join("/")}:${first}-${Math.min(last, Number.MAX_SAFE_INTEGER)}`,
    }));
  });
  return [...Map.groupBy(patterns, (one) => one.part)].map(([owner, own]) => ({
    part: owner,
    mutate: own.map(({ pattern }) => pattern),
  }));
}

/** In `api-test/`, the stand-in comes after the cases, and these are tests. */
function inStandIn(lines: readonly Lines[], path: string): readonly Lines[] {
  const declaration = /^export (async )?(function|const|class) \w+StandIn\b/;
  const start = readFileSync(path, "utf8")
    .split("\n")
    .findIndex((line) => declaration.test(line));
  if (start === -1) return [];
  return lines
    .map(({ first, last }) => ({ first: Math.max(first, start + 1), last }))
    .filter(({ first, last }) => first <= last);
}

type Mutation = {
  /** Null when nothing was altered. */
  readonly mutants: Mutants | null;
  readonly failures: readonly Failure[];
};

/** Puts mistakes on purpose in the code. Each one that no test of the same part accuses is a failure. */
export async function mutate({ part, mutate: lines }: Target, root: string): Promise<Mutation> {
  const folder = join(root, "packages", part);
  const tests = repositoryFiles(folder).filter((file) => file.endsWith(".test.ts"));
  if (tests.length === 0) {
    return { mutants: null, failures: [{ where: part, reason: "sem testes" }] };
  }
  const causes = judge(await runTests(folder, tests), tests);
  if (causes.length > 0) {
    const failure = { where: part, reason: "os testes já falhavam" };
    return { mutants: null, failures: [failure, ...causes] };
  }
  const mutants = await runStryker(folder, lines, tests);
  return { mutants, failures: mutants.survivors };
}

if (import.meta.main) {
  const { values } = parseArgs({
    options: { base: { type: "string", default: "origin/main" }, part: { type: "string" } },
  });
  const root = process.cwd();
  const targets = targetsOf(values, root);
  if (targets.length === 0) console.log("não há código a alterar");
  // One part at a time: Stryker by itself already takes the CPUs. What ended is written at once,
  // since the limit of the command may not let the next one end.
  for (const target of targets) {
    const result = await mutate(target, root);
    if (result.mutants) {
      const { accused, broken, survivors } = result.mutants;
      const counts = `${accused} acusados, ${broken} com erro ao rodar, ${survivors.length} sobreviventes`;
      console.log(`${target.part}: ${counts}`);
    }
    report(result.failures);
  }
}
