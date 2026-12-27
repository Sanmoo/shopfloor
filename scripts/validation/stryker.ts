import { existsSync, mkdtempDisposableSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join, resolve } from "node:path";
import type { Failure } from "./failures.ts";
import { runProgram } from "./run-program.ts";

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

const tools = resolve(import.meta.dirname, "../../node_modules");

/** `lines` and `tests` are paths from the folder of the package. Throws when Stryker does not reach the end. */
export async function runStryker(
  packageFolder: string,
  lines: readonly string[],
  tests: readonly string[],
): Promise<Mutants> {
  using folder = mkdtempDisposableSync(join(tmpdir(), "mutation-"));
  const reportFile = join(folder.path, "report.json");
  const configuration = join(folder.path, "stryker.json");
  const options = {
    testRunner: "tap",
    plugins: ["@stryker-mutator/tap-runner"],
    coverageAnalysis: "perTest",
    tap: { testFiles: tests, nodeArgs: ["--test-reporter=tap"], forceBail: true },
    disableTypeChecks: false,
    mutate: lines,
    mutator: { excludedMutations },
    // Outside the package, which stays as it was.
    tempDirName: join(folder.path, "sandbox"),
    reporters: ["json"],
    jsonReporter: { fileName: reportFile },
  };
  writeFileSync(configuration, JSON.stringify(options));
  const env = {
    ...process.env,
    // Stryker calls `node` by its name, and the first one in the path may be another version.
    PATH: [dirname(process.execPath), process.env["PATH"]].join(delimiter),
    // With this variable, which `node --test` gives to its children, Node ignores the reporter.
    NODE_TEST_CONTEXT: undefined,
    NODE_OPTIONS: undefined,
  };
  const args = ["run", configuration];
  const program = join(tools, ".bin/stryker");
  const { exitCode, stdout, stderr } = await runProgram(program, args, { cwd: packageFolder, env });
  if (exitCode !== 0 || !existsSync(reportFile)) {
    throw new Error(`o Stryker saiu com ${exitCode}: ${stdout}${stderr}`);
  }
  return readReport(JSON.parse(readFileSync(reportFile, "utf8")));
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
