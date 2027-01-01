import type { ChangeExport, ExportedReference } from "@factory/engineering/api/change-export";
import type { UnitReference } from "@factory/queries/api/unit-reference";
import { argumentsOf } from "./ready-line.ts";
import { type Answer, reply, table } from "./replies.ts";
import { linesToCopy, note } from "./terminal.ts";
import type { Reply } from "./types.ts";

/** `cycle`: as it was typed, with the `w`. */
export function replyToReference(
  kind: Exclude<Answer<UnitReference["work"]>["kind"], "found">,
  ticket: string,
  cycle: string | null,
): Reply {
  switch (kind) {
    case "unknown-ticket":
      return reply(2, `Esta Instalação não conhece o Ticket ${ticket}.`);
    case "unreadable":
      return reply(
        2,
        `O registro do Ticket ${ticket} está estragado. Os Trabalhos dele estão em \`factory problem\`.`,
      );
    case "unknown-cycle":
      return reply(2, `O Ticket ${ticket} não tem o Trabalho ${cycle}.`);
    case "no-work":
      return reply(2, `O Ticket ${ticket} ainda não teve um Trabalho.`);
    case "unavailable":
      return reply(3, "Condução: indisponível agora. Use o UUID.");
  }
}

const roles: Record<ExportedReference["role"], string> = {
  version: "versão",
  progress: "progresso",
  loose: "avulso",
};

const lacking = (missing: readonly string[]) =>
  missing.length === 1
    ? `Falta 1 commit, que não está mais inteiro nesta Instalação: ${missing[0]}.`
    : `Faltam ${missing.length} commits, que não estão mais inteiros nesta Instalação: ${missing.join(", ")}.`;

/** `into`: the whole path. */
export function replyToExport(
  answer: Answer<ChangeExport["exportCommits"]>,
  { unit, into }: { readonly unit: string; readonly into: string },
): Reply {
  const file = `${into}/${unit}.bundle`;
  switch (answer.kind) {
    case "exported": {
      const { dependsOn, references, missing } = answer;
      return reply(
        0,
        `Commits gravados em ${answer.file}.`,
        table(
          ["Commit", "O que é", "Completo"],
          references.map(({ commit, role, incomplete }) => [
            commit,
            roles[role],
            incomplete ? "não" : "sim",
          ]),
        ),
        ...(missing.length > 0
          ? [{ kind: "note", tone: "warn", text: lacking(missing) } as const]
          : []),
        note(
          `O arquivo parte do commit ${dependsOn}, que está no repositório. Para trazer os commits a um clone dele:`,
        ),
        linesToCopy(
          "git fetch origin",
          // `fetch.prune`, which many have, would delete what came from another Work.
          `git fetch --no-prune ${argumentsOf([answer.file, "refs/*:refs/factory-export/*"])}`,
        ),
      );
    }
    case "nothing-kept":
      return reply(2, "Este Trabalho não tem commits guardados.");
    case "commits-missing":
      return reply(
        2,
        "Os commits deste Trabalho não estão mais inteiros nesta Instalação. Nada foi gravado. O que já foi publicado está no GitHub, na branch dele ou na de destino.",
      );
    case "unreadable":
      return reply(
        2,
        "O registro deste Trabalho está estragado. Nada foi gravado. Siga «Registro estragado», no guia de instalação.",
      );
    case "unknown-unit":
      return reply(2, "Não existe esse Trabalho.");
    case "file-exists":
      return reply(
        2,
        `${file} já existe, e a Factory não o substitui. Pode ser o de uma exportação anterior.`,
      );
    case "not-a-folder":
      return reply(2, `${into} não é uma pasta que existe.`);
    case "not-written":
      return reply(1, `Não deu para gravar em ${file}: ${answer.reason}. Nada foi gravado.`);
  }
}
