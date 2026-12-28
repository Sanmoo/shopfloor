import type { Installation, Situation } from "@factory/administration/module";
import { programOf } from "@factory/cli/module";
import { showInstant } from "@factory/shared/display-time";
import type { Unopened } from "./opening.ts";

const damaged = "Siga «Registro estragado», no guia de instalação.";

export const tooLong = (socketBytes: number) =>
  `O caminho da Instalação é longo demais: o do socket teria ${socketBytes} bytes, e o limite é 107. Mova a Instalação.`;

export const taken = {
  controller: (pid: number) => `Já há um Controlador nesta Instalação (processo ${pid}).`,
  cli: (pid: number) =>
    `Um comando \`factory\` está com a Instalação há mais de 30 s (processo ${pid}).`,
};

/** Why nobody works over these records. Nothing for the ones that serve, or that may give place to new ones. */
export function situationRefusal(situation: Situation, root: string): string[] {
  switch (situation.kind) {
    case "no-records":
    case "own":
    case "other-closed":
      return [];
    case "own-closed": {
      const since = showInstant(situation.closedAt, "UTC");
      return [
        `Os registros estão encerrados desde ${since}. Para voltar a trabalhar com eles: \`factory records reopen\`.`,
      ];
    }
    case "other-open": {
      const { release } = situation;
      return [
        `Os registros são da Release ${release} e não estão encerrados. Encerre-os com ela: \`${programOf(root, release)} records close\`.`,
      ];
    }
    case "unreadable": {
      const { file, reason } = situation;
      return [
        `\`${file}\` não pode ser lido: ${reason}. A Factory não toca nos registros. ${damaged}`,
      ];
    }
  }
}

/** One for each problem of `config.yaml`. */
export function configurationRefusals(
  declared: Awaited<ReturnType<Installation["declared"]>>,
): string[] {
  switch (declared.kind) {
    case "valid":
      return [];
    case "unreadable":
      return [`O \`config.yaml\` não pode ser lido: ${declared.reason}.`];
    case "refused":
      return declared.problems.map(({ path, line, message, fix }) => {
        const place = path === null ? `linha ${line}` : `\`${path}\``;
        return `\`config.yaml\`, ${place}: ${message} ${fix}`;
      });
  }
}

export const databaseRefusal = ({ file, reason }: Unopened) =>
  `O banco \`${file}\` não abre: ${reason}. ${damaged}`;
