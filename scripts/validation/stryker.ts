import { existsSync } from "node:fs";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { delimiter, dirname, join } from "node:path";
import type { Failure } from "./judge.ts";
import type { Programs } from "./programs.ts";

/** What to alter in one part, and who judges. */
export type Target = {
  readonly part: string;
  /** Paths from the root, with the lines, as `<path>:<first>-<last>`. */
  readonly mutate: readonly string[];
  readonly tests: readonly string[];
};

export type Mutants = {
  readonly accused: number;
  /** The tests did not even end: the process died, or did not load. */
  readonly broken: number;
  /** One for each mutant that no test accuses. */
  readonly survivors: readonly Failure[];
};

/** What this command reads of the report of Stryker. Lines and columns count from 1. */
type Report = {
  readonly files: Readonly<
    Record<string, { readonly source: string; readonly mutants: readonly Mutant[] }>
  >;
};
type Mutant = {
  readonly status: string;
  readonly mutatorName: string;
  readonly replacement: string;
  readonly location: { readonly start: Position; readonly end: Position };
};
type Position = { readonly line: number; readonly column: number };

/** Texts are not altered. */
const excludedMutations = ["StringLiteral"];

const survivals: Readonly<Record<string, string>> = {
  Survived: "sobrevivente",
  NoCoverage: "sobrevivente, e nenhum teste passa por ali",
  Ignored: "sobrevivente, porque um comentário manda o Stryker ignorar",
};

/** Throws when Stryker does not reach the end. */
export async function runStryker(
  { mutate, tests }: Target,
  root: string,
  programs: Programs,
): Promise<Mutants> {
  const folder = await mkdtemp(join(programs.folder, "mutation-"));
  const report = join(folder, "report.json");
  const configuration = join(folder, "stryker.json");
  const options = {
    testRunner: "tap",
    plugins: ["@stryker-mutator/tap-runner"],
    coverageAnalysis: "perTest",
    tap: { testFiles: tests, nodeArgs: ["--test-reporter=tap"], forceBail: true },
    disableTypeChecks: false,
    mutate,
    mutator: { excludedMutations },
    tempDirName: join(folder, "sandbox"),
    // Stryker copies the working tree without reading `.gitignore`.
    ignorePatterns: ["/.worktrees"],
    reporters: ["json"],
    jsonReporter: { fileName: report },
  };
  await writeFile(configuration, JSON.stringify(options));
  const env = {
    ...process.env,
    // Stryker calls `node` by its name, and the first one in the path may be another version.
    PATH: [dirname(process.execPath), process.env["PATH"]].join(delimiter),
    // With this variable, which `node --test` gives to its children, Node ignores the reporter.
    NODE_TEST_CONTEXT: undefined,
  };
  const stryker = join(root, "node_modules/.bin/stryker");
  const output = await programs.run(stryker, ["run", configuration], { cwd: root, env });
  if (output.exitCode !== 0 || !existsSync(report)) {
    throw new Error(`o Stryker saiu com ${output.exitCode}: ${output.stdout}${output.stderr}`);
  }
  return readReport(JSON.parse(await readFile(report, "utf8")));
}

/** Stryker also exits with zero when a mutant survives. */
function readReport({ files }: Report): Mutants {
  const mutants = Object.entries(files).flatMap(([file, { source, mutants: own }]) =>
    // Stryker writes them in the order in which they ended.
    own
      .toSorted((a, b) => a.location.start.line - b.location.start.line)
      .filter(({ mutatorName }) => !excludedMutations.includes(mutatorName))
      .map((mutant) => ({ ...mutant, file, source })),
  );
  const survivors = mutants.flatMap(({ file, source, status, location, replacement }) => {
    const survival = survivals[status];
    if (survival === undefined) return [];
    const change = `${quote(textAt(source, location))} virou ${quote(replacement)}`;
    return [{ where: `${file}:${location.start.line}`, reason: `${survival}: ${change}` }];
  });
  const broken = mutants.filter(({ status }) => status === "RuntimeError").length;
  return { accused: mutants.length - survivors.length - broken, broken, survivors };
}

function textAt(source: string, { start, end }: Mutant["location"]): string {
  const lines = source.split("\n").slice(start.line - 1, end.line);
  // The end first: both may be in the same line.
  lines.push((lines.pop() ?? "").slice(0, end.column - 1));
  lines.unshift((lines.shift() ?? "").slice(start.column - 1));
  return lines.join("\n");
}

/** In one line, and only the beginning of a whole block. */
function quote(code: string): string {
  const line = code.replaceAll(/\s+/g, " ");
  return `\`${line.length > 100 ? `${line.slice(0, 100)}…` : line}\``;
}
