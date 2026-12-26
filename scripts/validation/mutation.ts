import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { changedFiles, changedLines, repositoryFiles, type Lines } from "./changed-files.ts";
import { judge, type Failure } from "./judge.ts";
import { createPrograms, type Programs } from "./programs.ts";
import { indented, seconds } from "./report.ts";
import { runTests } from "./run.ts";
import { runStryker, type Mutants, type Target } from "./stryker.ts";
import type { Clock } from "./times.ts";
import { ceilingFailure, everythingReasons } from "./validate.ts";

export type Options = {
  readonly base: string;
  /** Alters the whole part, and not only the changed lines. The base does not matter. */
  readonly part?: string | undefined;
  readonly root: string;
  readonly clock: Clock;
};

type PartResult = {
  readonly part: string;
  /** Null when nothing was altered. */
  readonly mutants: Mutants | null;
  readonly failures: readonly Failure[];
};

/** Everything that the report says. */
export type Mutation = Pick<Options, "base" | "part"> & {
  readonly results: readonly PartResult[];
  /** The parts that the ceiling did not let end. */
  readonly unfinished: readonly string[];
  readonly milliseconds: number;
  /** Empty: approved. */
  readonly failures: readonly Failure[];
};

type LinesByFile = ReadonlyMap<string, readonly Lines[]>;

/** Only a decision of a person changes this number. */
const ceiling = 600_000;

/** Puts mistakes on purpose in the code. Each one that no test of the same part accuses is a failure. */
export async function mutate({ base, part, root, clock }: Options): Promise<Mutation> {
  const files = repositoryFiles(root);
  const lines = part === undefined ? linesOfChange(base, root) : linesOfPart(part, files);
  const targets = targetsOf(lines, files, root);
  // Its end kills what is still running.
  using programs = createPrograms();
  const results: PartResult[] = [];
  const all = (async () => {
    // One part at a time: Stryker by itself already takes the CPUs.
    for (const target of targets) results.push(await resultOf(target, root, programs));
  })();
  const over = new AbortController();
  await Promise.race([all, clock.past(ceiling, over.signal)]);
  over.abort();

  const milliseconds = clock.elapsed();
  const unfinished = targets.slice(results.length).map((target) => target.part);
  const failures = results.flatMap((result) => result.failures);
  if (milliseconds > ceiling) failures.push(ceilingFailure(ceiling, unfinished));
  // A copy: what the end kills may still leave a result.
  return { base, part, results: [...results], unfinished, milliseconds, failures };
}

function linesOfChange(base: string, root: string): LinesByFile {
  const difference = changedFiles(base, root);
  if (difference.kind === "unknown") {
    throw new Error(`${everythingReasons[difference.reason]} (${base})`);
  }
  const { ancestor, files } = difference;
  const present = files.filter((file) => isAltered(file) && existsSync(join(root, file)));
  return new Map(present.map((file) => [file, changedLines(ancestor, root, file)]));
}

function linesOfPart(part: string, files: readonly string[]): LinesByFile {
  const own = files.filter((file) => partOf(file) === part);
  if (own.length === 0) throw new Error(`a parte não existe: ${part}`);
  return new Map(own.filter(isAltered).map((file) => [file, [{ first: 1, last: Infinity }]]));
}

function partOf(file: string): string | undefined {
  return /^src\/([^/]+)\//.exec(file)?.[1];
}

const neverAltered =
  /\/test\/|^src\/(assembly|[^/]+\/api|shared\/contract-cases|shared\/machine-needs)\//;

function isAltered(file: string): boolean {
  return partOf(file) !== undefined && file.endsWith(".ts") && !neverAltered.test(file);
}

function targetsOf(
  linesByFile: LinesByFile,
  files: readonly string[],
  root: string,
): readonly Target[] {
  const altered = [...linesByFile].flatMap(([file, changed]) => {
    const lines = file.includes("/api-test/") ? inStandIn(changed, join(root, file)) : changed;
    return lines.map(({ first, last }) => ({
      part: partOf(file) ?? "",
      pattern: `${file}:${first}-${Math.min(last, Number.MAX_SAFE_INTEGER)}`,
    }));
  });
  return [...Map.groupBy(altered, ({ part }) => part)].map(([part, own]) => ({
    part,
    mutate: own.map(({ pattern }) => pattern),
    tests: files.filter(
      (file) =>
        partOf(file) === part &&
        file.endsWith(".test.ts") &&
        !file.startsWith(`src/${part}/test/full/`),
    ),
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

async function resultOf(target: Target, root: string, programs: Programs): Promise<PartResult> {
  const { part, tests } = target;
  const notAltered = (reason: string, causes: readonly Failure[] = []): PartResult => ({
    part,
    mutants: null,
    failures: [{ where: part, reason }, ...causes],
  });
  if (tests.length === 0) return notAltered("sem testes");
  try {
    const results = await runTests([{ name: part, root, files: tests }], "ci", programs);
    const causes = judge(results, tests, "ci");
    if (causes.length > 0) return notAltered("os testes já falhavam", causes);
    const mutants = await runStryker(target, root, programs);
    return { part, mutants, failures: mutants.survivors };
  } catch (error) {
    return notAltered(`não deixou resultado: ${String(error)}`);
  }
}

/** The failures come last, because that is where who reads a long log looks. */
export function formatMutation(mutation: Mutation): string {
  const { base, part, results, unfinished, milliseconds, failures } = mutation;
  const reached = results.map((result) => `${result.part}: ${countOf(result)}`);
  if (reached.length === 0 && unfinished.length === 0) reached.push("não há código a alterar");
  const sections: [title: string, lines: readonly string[]][] = [
    ["Mutantes", [...reached, ...unfinished.map((name) => `${name}: não terminou`)]],
    ["Falhas", failures.map(({ where, reason }) => `**${where}**: ${indented(reason)}`)],
  ];
  const scope = part === undefined ? `linhas alteradas, com a base ${base}` : `parte ${part}, toda`;
  return [
    `# test:mutation: ${verdict(mutation)}`,
    `- Alcance: ${scope}\n- Tempo: ${seconds(milliseconds)}, com o teto de ${seconds(ceiling)}`,
    ...sections
      .filter(([, lines]) => lines.length > 0)
      .map(([title, lines]) => `## ${title}\n\n${lines.map((line) => `- ${line}`).join("\n")}`),
  ].join("\n\n");
}

function verdict({ milliseconds, failures }: Mutation): string {
  if (milliseconds > ceiling) return "incompleta";
  return failures.length > 0 ? "reprovada" : "verde";
}

function countOf({ mutants }: PartResult): string {
  if (!mutants) return "nada foi alterado";
  const { accused, broken, survivors } = mutants;
  return `${accused} acusados, ${broken} com erro ao rodar, ${survivors.length} sobreviventes`;
}
