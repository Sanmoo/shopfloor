import type { TestLine } from "./reporter.ts";
import type { Mode, ProcessResult } from "./run.ts";

export type Failure = {
  /** The test, as `<file> > <names>`, the file or the process. */
  readonly where: string;
  readonly reason: string;
};

/**
 * Every failure; an empty list is the approval. A test only passes when it really passed, so what
 * should have run and left no trace fails too. `expected` are the files that should have run.
 */
export function judge(
  results: readonly ProcessResult[],
  expected: readonly string[],
  mode: Mode,
): readonly Failure[] {
  const lines = results.flatMap((result) => result.lines);
  const seen = new Set(lines.map(({ file }) => file));
  const ended = new Set(results.flatMap(({ exitCode, files }) => (exitCode === 0 ? files : [])));
  return [
    ...results.flatMap(processFailure),
    ...lines.flatMap(({ file, name, ...line }) => {
      const reason = lineFailure(line, mode);
      return reason === null ? [] : { where: name === "" ? file : `${file} > ${name}`, reason };
    }),
    ...expected
      .filter((file) => !seen.has(file))
      .map((file) => ({
        where: file,
        reason: ended.has(file) ? "nenhum teste no arquivo" : "devia rodar e não deixou resultado",
      })),
  ];
}

function processFailure({ name, exitCode, lines, stderr }: ProcessResult): readonly Failure[] {
  if (exitCode === 0) return [];
  if (exitCode === null) return [{ where: name, reason: "o processo foi morto por um sinal" }];
  const text = stderr.trim();
  if (text) return [{ where: name, reason: `o processo saiu com ${exitCode}: ${text}` }];
  if (lines.some(({ result }) => result === "fail")) return [];
  return [{ where: name, reason: `o processo saiu com ${exitCode}, e nenhum teste falhou` }];
}

function lineFailure(line: Omit<TestLine, "file" | "name">, mode: Mode): string | null {
  if (line.result === "fail") return line.error ?? "falhou";
  if (line.todo !== undefined) return "marcado com todo";
  if (line.expectFailure !== undefined) return "marcado com expectFailure";
  if (line.skip === undefined) return null;
  const accepted = acceptedSkip(line);
  if (!accepted) return `skip sem um motivo aceito: ${line.skip}`;
  if (accepted.kind === "contract" || mode === "ci") return null;
  return `não rodou: falta ${accepted.detail}`;
}

/** The pieces that `needs` of `machine-needs` looks for. Any other lack, such as Go, is a failure. */
const piece = "(?:user-namespaces|bubblewrap|git-2\\.31)";
const acceptedReason = new RegExp(
  `^(?:contract: (.*\\S.*)|missing: (${piece}(?:, ${piece})*))$`,
  "s",
);

/** Null when the test ran, and when its reason to skip is not one of the two. */
export function acceptedSkip({ skip }: Pick<TestLine, "skip">) {
  const [, contract, missing] = acceptedReason.exec(String(skip)) ?? [];
  if (contract) return { kind: "contract", detail: contract } as const;
  if (missing) return { kind: "missing", detail: missing } as const;
  return null;
}
