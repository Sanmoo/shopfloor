import { resolve } from "node:path";
import type { Command, NotApplied } from "@factory/administration/api/types";
import { replyToDefinitionApply, replyToDefinitionCheck } from "./definition-replies.ts";
import {
  replyToApply,
  replyToCheck,
  replyToClose,
  replyToCopy,
  replyToReopen,
  replyToStop,
  replyToVerify,
  replyToView,
} from "./replies.ts";
import { replyToGive } from "./ticket-replies.ts";
import type { Contracts, Need, Reply } from "./types.ts";
import { ticketForm, withUnit, workReference } from "./work-reference.ts";
import { replyToExport } from "./work-replies.ts";

/** What was typed besides the words of the line. */
export type Typed = {
  readonly id: string | null;
  readonly reference: string | null;
  /** What comes after the act: a commit, a file or a folder. Of a ticket, everything after the reference. */
  readonly value: string | null;
  /** From 1 to 1000. */
  readonly limit: string | null;
  /** The name of a source, in the Definition. */
  readonly source: string | null;
};

/** What the line calls after `open`. */
type Called = {
  readonly needs: Need;
  /** The deadline of each call through the socket. Without it, 30. */
  readonly seconds?: number;
  /** '<subject>.<function>' */
  readonly function: string;
};

/** `name`: in the help. `form`: without it, only who owns the thing knows whether it exists. */
type Reference =
  /** `of`: what it is the identity of. */
  | { readonly name: "<identidade>"; readonly of: "do Recurso" | "da Sessão" }
  | {
      readonly name: "<referência>" | "<trabalho>";
      readonly form: RegExp;
      /** What it has to be. */
      readonly what: string;
    };

const ticket: Reference = {
  name: "<referência>",
  form: ticketForm,
  what: "um Ticket. Use a referência, como `acme/app#41`, ou o endereço da issue.",
};

/** A line, as the team types it. */
export type Line = {
  readonly noun: string;
  /** null: the noun is the whole line. */
  readonly act: string | null;
  /** What comes before the act. */
  readonly reference?: Reference;
  /** What makes it another line. The one without it comes first. */
  readonly option?: "history" | "ended";
  /** What comes after it, as the help shows. What is between `<` and `>` cannot be missing. `<texto>`: every word that is left, in
   *  the place of the act. */
  readonly takes?:
    | "[commit]"
    | "<commit>"
    | "<arquivo>"
    | "<pasta>"
    | "<texto>"
    | "[--limit <n>]"
    | "[--source <fonte>]";
  /** What `<texto>` may be, for the help. Who reads it is another context: its answer is the one that counts. */
  readonly texts?: readonly (readonly [text: string, phrase: string])[];
  /** The phrase of the help. After the first line of a noun, it goes on from that one. */
  readonly help: string;
} & (
  | { readonly kind: "setup" }
  | { readonly kind: "run" }
  | (Called & {
      /** Changes nothing in the Factory: without an answer, nothing is unknown. */
      readonly kind: "reading";
      /** `folder`: the current one. */
      ask(contracts: Contracts, typed: Typed, folder: () => string): Promise<Reply>;
    })
  | (Called & {
      /** An act that may be repeated as it is. */
      readonly kind: "without-identity";
      ask(contracts: Contracts, typed: Typed): Promise<Reply>;
    })
  | (Called & {
      readonly kind: "with-identity";
      ask(contracts: Contracts, command: Command, typed: Typed): Promise<Reply | NotApplied>;
    })
);

/** The Definition is read from GitHub or from another repository. */
const throughNetwork = 130;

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
    noun: "status",
    act: null,
    help: "Mostra o que espera uma pessoa, o que anda e o que está na fila",
    kind: "reading",
    needs: "read",
    function: "views.status",
    ask: async ({ views }) => replyToView(await views.status()),
  },
  {
    noun: "problem",
    act: null,
    help: "Mostra o que parou na Factory e como resolver",
    kind: "reading",
    needs: "read",
    function: "views.problems",
    ask: async ({ views }) => replyToView(await views.problems()),
  },
  {
    noun: "config",
    act: null,
    help: "Mostra a Configuração vigente",
    kind: "reading",
    needs: "read",
    function: "views.configuration",
    ask: async ({ views }) => replyToView(await views.configuration()),
  },
  {
    noun: "config",
    act: null,
    option: "history",
    help: "as revisões dela",
    kind: "reading",
    needs: "read",
    function: "views.configurationHistory",
    ask: async ({ views }) => replyToView(await views.configurationHistory()),
  },
  {
    noun: "config",
    act: "check",
    help: "confere o `config.yaml`, sem aplicar",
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
    noun: "quota",
    act: null,
    help: "Mostra a cota do GitHub e as janelas fechadas",
    kind: "reading",
    needs: "read",
    function: "views.quota",
    ask: async ({ views }) => replyToView(await views.quota()),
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
  {
    noun: "definition",
    act: null,
    help: "Mostra a Definição aplicada",
    kind: "reading",
    needs: "read",
    function: "views.definition",
    ask: async ({ views }) => replyToView(await views.definition()),
  },
  {
    noun: "definition",
    act: null,
    option: "history",
    takes: "[--limit <n>]",
    help: "as aplicações",
    kind: "reading",
    needs: "read",
    function: "views.definitionHistory",
    ask: async ({ views }, { limit }) =>
      replyToView(await views.definitionHistory({ limit: Number(limit ?? 50) })),
  },
  {
    noun: "definition",
    act: "check",
    takes: "[commit]",
    help: "confere um commit, ou a ponta da branch",
    kind: "without-identity",
    needs: "act",
    seconds: throughNetwork,
    function: "definition-application.check",
    ask: async ({ definitionApplication }, { value: commit }) =>
      replyToDefinitionCheck(await definitionApplication.check({ commit })),
  },
  {
    noun: "definition",
    act: "apply",
    takes: "<commit>",
    help: "aplica um commit",
    kind: "with-identity",
    needs: "act",
    seconds: throughNetwork,
    function: "definition-application.apply",
    async ask({ definitionApplication }, command, typed) {
      // Without one, the line is not valid.
      const commit = typed.value!;
      return replyToDefinitionApply(await definitionApplication.apply({ command, commit }), commit);
    },
  },
  {
    noun: "ticket",
    act: null,
    takes: "[--source <fonte>]",
    help: "Lista os Tickets",
    kind: "reading",
    needs: "read",
    function: "views.tickets",
    ask: async ({ views }, { source }) => replyToView(await views.tickets({ source })),
  },
  {
    noun: "ticket",
    reference: ticket,
    act: null,
    help: "com a referência, mostra um",
    kind: "reading",
    needs: "read",
    function: "views.ticket",
    // Without it, it is the line above.
    ask: async ({ views }, { reference }) =>
      replyToView(await views.ticket({ ticket: reference! })),
  },
  {
    noun: "ticket",
    reference: ticket,
    act: null,
    takes: "<texto>",
    texts: [
      ["interrupt", "Interrompe o Trabalho e guarda o que já foi feito"],
      ["resume", "Continua o Trabalho que foi interrompido"],
      ["cancel", "Encerra o Trabalho sem entregar. Não dá para desfazer"],
      ["limit minutes <n>", "Fixa o limite de tempo do Trabalho inteiro, em minutos"],
      ["limit cost <n>", "Fixa o limite de custo do Trabalho inteiro, em dólares"],
      [
        "aN resume [minutes <n>] [cost <n>]",
        "Continua depois do Aviso aN, como a1, e fixa o limite de que ele fala",
      ],
      ["aN limit minutes <n>", "Só fixa o limite de tempo de que o Aviso fala"],
      ["aN limit cost <n>", "Só fixa o limite de custo de que o Aviso fala"],
      ["aN discard [código]", "Mostra o que não foi guardado; com o código, aceita a perda"],
      ["wN discard [código]", "O mesmo, num Trabalho que já terminou, como w1"],
      ["check", "Tenta de novo, uma vez, o que a Factory deixou de tentar sozinha neste Ticket"],
    ],
    help: "manda um comando a um Ticket. `check` tenta de novo o que parou",
    kind: "with-identity",
    needs: "act",
    function: "ticket-commands.give",
    async ask({ ticketCommands }, command, { reference, value }) {
      // The line is not valid without both.
      const given = { ticket: reference!, text: value! };
      return replyToGive(await ticketCommands.give({ command, ...given }), given);
    },
  },
  {
    noun: "work",
    act: null,
    help: "Lista os Trabalhos ativos",
    kind: "reading",
    needs: "read",
    function: "views.works",
    // The limit is only of the ended ones.
    ask: async ({ views }) => replyToView(await views.works({ ended: false, limit: 50 })),
  },
  {
    noun: "work",
    act: null,
    option: "ended",
    takes: "[--limit <n>]",
    help: "os encerrados",
    kind: "reading",
    needs: "read",
    function: "views.works",
    ask: async ({ views }, { limit }) =>
      replyToView(await views.works({ ended: true, limit: Number(limit ?? 50) })),
  },
  {
    noun: "work",
    reference: workReference,
    act: null,
    help: "mostra um Trabalho",
    kind: "reading",
    needs: "read",
    function: "views.work",
    ask: (contracts, typed) =>
      // Without one, it is the first line.
      withUnit(contracts, typed.reference!, async (unit) =>
        replyToView(await contracts.views.work({ unit })),
      ),
  },
  {
    noun: "work",
    reference: workReference,
    act: null,
    option: "history",
    help: "o que os agentes fizeram",
    kind: "reading",
    needs: "read",
    function: "views.workHistory",
    ask: (contracts, typed) =>
      // Without one, the line is not valid.
      withUnit(contracts, typed.reference!, async (unit) =>
        replyToView(await contracts.views.workHistory({ unit })),
      ),
  },
  {
    noun: "work",
    reference: workReference,
    act: "export",
    takes: "<pasta>",
    help: "grava os commits do Trabalho num arquivo do Git",
    kind: "reading",
    needs: "read",
    // Git packs all the code again, and a large one takes longer than any other answer.
    seconds: 600,
    function: "change-export.exportCommits",
    ask(contracts, typed, folder) {
      // Without them, the line is not valid. Who writes it is another process, in another folder.
      const into = resolve(folder(), typed.value!);
      return withUnit(contracts, typed.reference!, async (unit) =>
        replyToExport(await contracts.changeExport.exportCommits({ unit, into }), { unit, into }),
      );
    },
  },
  {
    noun: "image",
    act: null,
    help: "Lista as Imagens",
    kind: "reading",
    needs: "read",
    function: "views.images",
    ask: async ({ views }) => replyToView(await views.images()),
  },
  {
    noun: "resource",
    reference: { name: "<identidade>", of: "do Recurso" },
    act: "verify",
    help: "Lê de novo, no provedor, a situação de uma Sandbox",
    kind: "with-identity",
    needs: "act",
    function: "resource-acts.verifyAgain",
    async ask({ resourceActs }, command, typed) {
      // Without one, the line is not valid.
      const resource = typed.reference!;
      return replyToVerify(await resourceActs.verifyAgain({ command, resource }), resource);
    },
  },
  {
    noun: "session",
    reference: { name: "<identidade>", of: "da Sessão" },
    act: "export",
    takes: "<arquivo>",
    help: "Grava a conversa de um agente",
    kind: "reading",
    needs: "read",
    function: "run-sessions.copy",
    async ask({ runSessions }, typed, folder) {
      // Without them, the line is not valid.
      const session = typed.reference!;
      // Who writes it is another process, in another folder.
      const into = resolve(folder(), typed.value!);
      return replyToCopy(await runSessions.copy({ session, into }), into);
    },
  },
];
