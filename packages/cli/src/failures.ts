import { showInstant } from "@factory/shared/display-time";
import { programOf } from "./ready-line.ts";
import { alreadyStopped, reply } from "./replies.ts";
import { linesToCopy } from "./terminal.ts";
import { NoAnswer, type Opened, type Reply } from "./types.ts";

/** Why nobody works over these records. The start of a Controller says the same. */
export function recordsRefused(
  situation: Extract<Opened, { kind: "own-closed" | "other-open" | "unreadable" }>,
  root: string,
): string {
  switch (situation.kind) {
    case "own-closed": {
      const since = showInstant(situation.closedAt, "UTC");
      return `Os registros estão encerrados desde ${since}: só dá para consultar e exportar. Para voltar a trabalhar com eles: \`factory records reopen\`.`;
    }
    case "other-open": {
      const { release } = situation;
      return `Os registros são da Release ${release} e não estão encerrados. Encerre-os com ela: \`${programOf(root, release)} records close\`.`;
    }
    case "unreadable":
      return `\`${situation.file}\` não pode ser lido: ${situation.reason}. A Factory não toca nos registros. Siga «Registro estragado», no guia de instalação.`;
  }
}

/** Why the line was not even asked. `noun`: the one of the line. */
export function notOpened(
  opened: Exclude<Opened, { kind: "open" | "declared" }>,
  root: string,
  noun: string,
): Reply {
  // Only who has the lock finds the records damaged: there is no Controller.
  const stopped = noun === "stop" ? `${alreadyStopped} ` : "";
  switch (opened.kind) {
    case "machine-refused":
      return reply(2, opened.reasons.join("\n"));
    case "controller-silent":
      return reply(
        3,
        `O Controlador está com a Instalação (processo ${opened.pid}), mas não respondeu em 5 s. Nada foi enviado. Ele pode estar partindo: repita. Se continuar assim, leia o registro dele.`,
      );
    case "busy":
      return reply(
        3,
        `Outro comando \`factory\` está usando a Instalação (processo ${opened.pid}). Nada foi feito. Repita.`,
      );
    case "no-records": {
      const next = opened.hasConfiguration
        ? "Rode `factory config apply` para criá-los."
        : "Rode `factory setup` primeiro.";
      return reply(2, `Esta Instalação ainda não tem registros. ${next}`);
    }
    case "own-closed":
    case "other-open":
      return reply(2, recordsRefused(opened, root));
    case "unreadable":
      return reply(2, stopped + recordsRefused(opened, root));
    case "other-closed": {
      const { release, archiveAs } = opened;
      return reply(
        2,
        `Os registros são da Release ${release} e estão encerrados. O próximo \`factory run\` os guarda em \`archive/${archiveAs}/\` e começa outros. Para consultá-los: \`${programOf(root, release)} status\`.`,
      );
    }
    case "database":
      return reply(
        2,
        `${stopped}O banco \`${opened.file}\` não abre: ${opened.reason}. Nada foi feito. Siga «Registro estragado», no guia de instalação. As leituras continuam, sem esta parte.`,
      );
    case "storage-failed": {
      const text = `A CLI não conseguiu ler ou gravar na pasta da Instalação: ${opened.reason}.`;
      return reply(1, opened.hasCreated ? text : `${text} Nada foi feito.`);
    }
  }
}

export const defect = (error: unknown): Reply =>
  reply(1, `Defeito da CLI: ${(error as Error).message}.`);

/** What to say when the answer did not come, and nobody knows whether what was asked was done. */
export type Unknown = (cause: string) => Reply;

export const readingFailed: Unknown = (cause) => reply(3, `A leitura falhou: ${cause}. Repita.`);

/** The identity of an act was not even made. */
export const nothingSent: Unknown = (cause) => reply(3, `Nada foi enviado: ${cause}. Repita.`);

/** `repeated`: the whole line, with the identity. Without one, the line that was typed serves. */
export const unknownResult =
  (repeated?: string): Unknown =>
  (cause) => {
    const text = `A CLI não sabe se o comando valeu: ${cause}.`;
    return repeated === undefined
      ? reply(4, `${text} Repita a mesma linha: ela não duplica o efeito.`)
      : reply(4, `${text} Para repetir sem duplicar o efeito:`, linesToCopy(repeated));
  };

/** An exception is never a refusal: the context may have recorded the effect before it threw. */
export function notAnswered(
  error: unknown,
  {
    typed,
    root,
    release,
    seconds,
    whenUnknown,
  }: {
    /** The line, without `factory`. */
    readonly typed: string;
    readonly root: string;
    readonly release: string;
    readonly seconds: number;
    readonly whenUnknown: Unknown;
  },
): Reply {
  if (!(error instanceof NoAnswer)) {
    return whenUnknown(`o comando falhou nesta máquina: ${(error as Error).message}`);
  }
  switch (error.reason) {
    case "timed-out":
      return whenUnknown(`não houve resposta em ${seconds} s`);
    case "dropped":
      return whenUnknown("a conexão caiu");
    case "failed":
      return whenUnknown("o Controlador falhou; a causa está no registro dele");
    case "not-exposed":
      return defect(error);
    case "other-release":
      return reply(
        2,
        `O Controlador roda a Release ${error.release}, e esta CLI é da ${release}. Nada foi feito. Para falar com ele:`,
        linesToCopy(`${programOf(root, error.release!)} ${typed}`),
      );
  }
}
