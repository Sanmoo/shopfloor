import type { TestLine } from "./reporter.ts";
import type { ProcessResult } from "./run.ts";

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
): readonly Failure[] {
  const lines = results.flatMap((result) => result.lines);
  const seen = new Set(lines.map(({ file }) => file));
  const ended = new Set(results.flatMap(({ exitCode, files }) => (exitCode === 0 ? files : [])));
  return [
    ...results.flatMap(processFailure),
    ...lines.flatMap(({ file, name, ...line }) => {
      const reason = lineFailure(line);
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

function lineFailure(line: Omit<TestLine, "file" | "name">): string | null {
  if (line.result === "fail") return line.error ?? "falhou";
  if (line.todo !== undefined) return "marcado com todo";
  if (line.expectFailure !== undefined) return "marcado com expectFailure";
  if (line.skip === undefined) return null;
  return contractReason(line) === null ? `skip sem um motivo aceito: ${line.skip}` : null;
}

/** Why a contract lets the test not run: the only reason to skip that is accepted. Null without it. */
export function contractReason({ skip }: Pick<TestLine, "skip">): string | null {
  return /^contract: (.*\S.*)$/s.exec(String(skip))?.[1] ?? null;
}
