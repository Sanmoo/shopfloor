import type { Installation, Situation } from "@factory/administration/module";
import { configurationNotRead, recordsRefused } from "@factory/cli/module";
import type { Unopened } from "./opening.ts";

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
    case "own-closed":
    case "other-open":
    case "unreadable":
      return [recordsRefused(situation, root)];
  }
}

/** One for each problem of `config.yaml`. */
export function configurationRefusals(
  declared: Awaited<ReturnType<Installation["declared"]>>,
): string[] {
  switch (declared.kind) {
    case "valid":
      return [];
    case "missing":
    case "unreadable":
      return [configurationNotRead(declared)];
    case "refused":
      return declared.problems.map(({ path, line, message, fix }) => {
        const place = path === null ? `linha ${line}` : `\`${path}\``;
        return `\`config.yaml\`, ${place}: ${message} ${fix}`;
      });
  }
}

export const databaseRefusal = ({ file, reason }: Unopened) =>
  `O banco \`${file}\` não abre: ${reason}. Siga «Registro estragado», no guia de instalação.`;
