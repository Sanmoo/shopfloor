import type { Command, NotApplied } from "@factory/administration/api/types";
import { replyToApply, replyToCheck, replyToClose, replyToReopen, replyToStop } from "./replies.ts";
import type { Contracts, Need, Reply } from "./types.ts";

/** What the line calls after `open`. */
type Called = {
  readonly needs: Need;
  /** '<subject>.<function>' */
  readonly function: string;
};

/** A line, as the team types it. */
export type Line = {
  readonly noun: string;
  /** null: the noun is the whole line. */
  readonly act: string | null;
  /** The phrase of the help. After the first line of a noun, it goes on from that one. */
  readonly help: string;
} & (
  | { readonly kind: "setup" }
  | { readonly kind: "run" }
  | (Called & {
      /** Changes nothing: without an answer, nothing is unknown. */
      readonly kind: "reading";
      ask(contracts: Contracts): Promise<Reply>;
    })
  | (Called & {
      readonly kind: "with-identity";
      ask(contracts: Contracts, command: Command): Promise<Reply | NotApplied>;
    })
);

export const lines: readonly Line[] = [
  { noun: "setup", act: null, help: "Cria o que falta na pasta da Instalação", kind: "setup" },
  { noun: "run", act: null, help: "Inicia o Controlador", kind: "run" },
  {
    noun: "stop",
    act: null,
    help: "Manda o Controlador parar, guardando o progresso",
    kind: "with-identity",
    needs: "act",
    function: "installation-control.stop",
    ask: async ({ installationControl }, command) =>
      replyToStop(await installationControl.stop({ command })),
  },
  {
    noun: "config",
    act: "check",
    help: "Confere o `config.yaml`, sem aplicar",
    kind: "reading",
    needs: "check-configuration",
    function: "configuration-application.check",
    ask: async ({ configurationApplication }) =>
      replyToCheck(await configurationApplication.check()),
  },
  {
    noun: "config",
    act: "apply",
    help: "aplica o `config.yaml`",
    kind: "with-identity",
    needs: "apply-configuration",
    function: "configuration-application.apply",
    ask: async ({ configurationApplication }, command) =>
      replyToApply(await configurationApplication.apply({ command })),
  },
  {
    noun: "records",
    act: "close",
    help: "Encerra os registros, antes de trocar de Release",
    kind: "with-identity",
    needs: "records",
    function: "installation-control.closeRecords",
    ask: async ({ installationControl }, command) =>
      replyToClose(await installationControl.closeRecords({ command })),
  },
  {
    noun: "records",
    act: "reopen",
    help: "reabre os registros",
    kind: "with-identity",
    needs: "records",
    function: "installation-control.reopenRecords",
    ask: async ({ installationControl }, command) =>
      replyToReopen(await installationControl.reopenRecords({ command })),
  },
];
