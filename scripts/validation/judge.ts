import type { Failure } from "./failures.ts";
import type { TestLine } from "./reporter.ts";
import type { ProcessResult } from "./run.ts";

/**
 * Every failure; an empty list is the approval. A test only passes when it really passed, so what
 * should have run and left no trace fails too. `expected` are the files that should have run.
 */
export function judge(result: ProcessResult, expected: readonly string[]): readonly Failure[] {
  const { lines, exitCode } = result;
  const seen = new Set(lines.map(({ file }) => file));
  return [
    ...processFailure(result),
    ...lines.flatMap(({ file, name, ...line }) => {
      const reason = lineFailure(line);
      return reason === null ? [] : { where: name === "" ? file : `${file} > ${name}`, reason };
    }),
    ...expected
      .filter((file) => !seen.has(file))
      .map((file) => ({
        where: file,
        reason: exitCode === 0 ? "nenhum teste no arquivo" : "devia rodar e não deixou resultado",
      })),
  ];
}

function processFailure({ exitCode, lines, stderr }: ProcessResult): readonly Failure[] {
  if (exitCode === 0) return [];
  const failure = (reason: string) => [{ where: "o processo dos testes", reason }];
  if (exitCode === null) return failure("foi morto por um sinal");
  const text = stderr.trim();
  if (text) return failure(`saiu com ${exitCode}: ${text}`);
  if (lines.some(({ result }) => result === "fail")) return [];
  return failure(`saiu com ${exitCode}, e nenhum teste falhou`);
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
