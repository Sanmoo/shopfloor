import type { NotApplied } from "@factory/administration/api/types";
import type {
  Change,
  DefinitionApplication,
  NotTried,
} from "@factory/definition/api/definition-application";
import type { DefinitionVersion, Diagnostic } from "@factory/definition/api/types";
import type { Block } from "@factory/queries/api/types";
import { reply, table, tableOfProblems, type Answer } from "./replies.ts";
import { note } from "./terminal.ts";
import type { Reply } from "./types.ts";

const kinds: Record<Change["change"], string> = {
  added: "novo",
  removed: "saiu",
  changed: "mudou",
};

/** Of one side of a change. Without a value in any of them, it is a file. */
function shown({ before, after, change }: Change, side: "before" | "after"): string | null {
  if (before === null && after === null) {
    const isThere = change !== (side === "before" ? "added" : "removed");
    return isThere ? "conteúdo do arquivo" : null;
  }
  return (side === "before" ? before : after)?.replace(/^(.{200}).+$/su, "$1…") ?? null;
}

function changesOf({
  changes,
  base,
}: {
  readonly changes: readonly Change[] | null;
  readonly base: DefinitionVersion | null;
}): Block {
  if (changes === null) {
    return note(
      base === null
        ? "É a primeira Definição desta Instalação."
        : "Não foi possível comparar com a aplicada.",
    );
  }
  if (changes.length === 0) return note("Nada muda no comportamento.");
  return table(
    ["Caminho", "Mudança", "Vale já", "Antes", "Depois"],
    changes.map((change) => [
      change.path,
      kinds[change.change],
      change.reachesRunning ? "sim" : "não",
      shown(change, "before"),
      shown(change, "after"),
    ]),
  );
}

const placeOf = ({ file, line, column }: Diagnostic) =>
  [file, line, column].filter((part) => part !== null).join(":") || null;

const isWarning = ({ severity }: Diagnostic) => severity === "warning";

const problemsOf = (diagnostics: readonly Diagnostic[]) =>
  tableOfProblems(
    diagnostics.filter((one) => !isWarning(one)),
    placeOf,
  );

const warningsOf = (diagnostics: readonly Diagnostic[]) =>
  tableOfProblems(diagnostics.filter(isWarning), placeOf, "Avisos");

function refused(
  answer: Parameters<typeof changesOf>[0] & {
    readonly version: DefinitionVersion;
    readonly diagnostics: readonly Diagnostic[];
  },
  ...repaired: readonly Block[]
): Reply {
  return reply(
    2,
    `A Definição ${answer.version} não pode ser aplicada. Nada mudou.`,
    ...repaired,
    problemsOf(answer.diagnostics),
    changesOf(answer),
    warningsOf(answer.diagnostics),
  );
}

const inconclusive = (diagnostics: readonly Diagnostic[], ...repaired: readonly Block[]) =>
  reply(
    3,
    "Não foi possível conferir. Nada mudou.",
    ...repaired,
    problemsOf(diagnostics),
    warningsOf(diagnostics),
  );

function notTried({ kind }: NotTried): Reply {
  switch (kind) {
    case "incomplete-commit":
      return reply(2, "Use o commit inteiro, com 40 dígitos.");
    case "no-configuration":
      return reply(2, "A Instalação não tem Configuração vigente: `factory config apply`.");
    case "not-now":
      return reply(3, "O Controlador está parando e não aceita isto agora. Nada mudou.");
  }
}

export function replyToDefinitionCheck(answer: Answer<DefinitionApplication["check"]>): Reply {
  const repaired =
    "repaired" in answer && answer.repaired
      ? [note("A cópia guardada deste commit estava estragada e foi consertada.")]
      : [];
  switch (answer.kind) {
    case "valid":
      return reply(
        0,
        `O commit ${answer.commit} pode ser aplicado.`,
        ...repaired,
        changesOf(answer),
        warningsOf(answer.diagnostics),
        note(`Para aplicar: \`factory definition apply ${answer.commit}\`.`),
      );
    case "refused":
      return refused(answer, ...repaired);
    case "inconclusive":
      return inconclusive(answer.diagnostics, ...repaired);
    case "incomplete-commit":
    case "no-configuration":
    case "not-now":
      return notTried(answer);
  }
}

type Superseded = Extract<Answer<DefinitionApplication["apply"]>, { kind: "superseded" }>;
const causes: Record<Superseded["cause"], string> = {
  binding: "um Trabalho começou",
  definition: "outra Definição foi aplicada",
  configuration: "a Configuração mudou",
};

/** `commit`: the one that was typed. */
export function replyToDefinitionApply(
  answer: Answer<DefinitionApplication["apply"]>,
  commit: string,
): Reply | NotApplied {
  switch (answer.kind) {
    case "applied":
      return reply(
        0,
        `Aplicada a Definição ${answer.version}. Antes: ${answer.base ?? "nenhuma"}.`,
        changesOf(answer),
        warningsOf(answer.diagnostics),
      );
    case "restored":
      return reply(
        0,
        "Esta já é a Definição aplicada. A cópia dela estava estragada e foi consertada.",
      );
    case "nothing-to-apply":
      return reply(0, "Esta já é a Definição aplicada.");
    case "refused":
      return refused(answer);
    case "superseded":
      return reply(
        2,
        `Nada foi aplicado, porque algo mudou durante a conferência: ${causes[answer.cause]}. Confira de novo: \`factory definition check ${commit}\`.`,
      );
    case "inconclusive":
      return inconclusive(answer.diagnostics);
    case "incomplete-commit":
    case "no-configuration":
    case "not-now":
      return notTried(answer);
    case "conflict":
    case "stale-epoch":
      return answer;
  }
}
