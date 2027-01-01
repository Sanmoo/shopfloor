import type {
  ConfigurationApplication,
  NotAccepted,
} from "@factory/administration/api/configuration-application";
import type { InstallationControl } from "@factory/administration/api/installation-control";
import type { InstallationPreparation } from "@factory/administration/api/installation-preparation";
import type { Change, NotApplied, Problem, Waiting } from "@factory/administration/api/types";
import type { RunSessions } from "@factory/execution/api/run-sessions";
import type { Block, Shown } from "@factory/queries/api/types";
import type { ResourceActs } from "@factory/resources/api/resource-acts";
import { argumentsOf } from "./ready-line.ts";
import { linesToCopy, note } from "./terminal.ts";
import type { ExitCode, Opened, Reply } from "./types.ts";

export type Answer<Operation extends (...request: never[]) => Promise<unknown>> = Awaited<
  ReturnType<Operation>
>;

export const alreadyStopped = "O Controlador já está parado.";

export const reply = (code: ExitCode, text: string, ...blocks: readonly Block[]): Reply => ({
  code,
  blocks: [note(text), ...blocks],
});

/** null: absent. Without rows, it is left out. */
export const table = (
  columns: readonly string[],
  rows: readonly (readonly (string | null)[])[],
  heading: string | null = null,
  main?: string,
): Block => ({
  kind: "table",
  heading,
  columns,
  main,
  rows: rows.map((cells) => ({
    cells: cells.map((text) => ({ text: text ?? "—", link: null })),
    next: [],
  })),
  empty: null,
});

const tableOfChanges = (changes: readonly Change[]) =>
  table(
    ["Item", "Antes", "Depois"],
    changes.map(({ path, before, after }) => [path, before, after]),
  );

/** `where`: null, it is of no place. */
export const tableOfProblems = <Found extends Pick<Problem, "message" | "fix" | "affected">>(
  problems: readonly Found[],
  where: (problem: Found) => string | null,
  heading: string | null = null,
) =>
  table(
    ["Onde", "Problema", "Como corrigir"],
    problems.map((problem) => {
      const { message, fix, affected } = problem;
      const whole = affected.length === 0 ? fix : `${fix} Afeta: ${affected.join(", ")}.`;
      return [where(problem), message, whole];
    }),
    heading,
    "Problema",
  );

const inConfiguration = ({ path, line }: Problem) =>
  path ?? (line === null ? null : `config.yaml:${line}`);

/** 3: some part of it did not answer, and its place says so. */
export function replyToView(answer: Shown): Reply {
  switch (answer.kind) {
    case "read": {
      const { complete, blocks } = answer.view;
      return { code: complete ? 0 : 3, blocks };
    }
    case "unknown":
      return reply(2, answer.text);
  }
}

export const rootTooLong = (socketBytes: number) =>
  `O caminho da Instalação é longo demais: o do socket teria ${socketBytes} bytes, e o limite é 107. Mova a Instalação.`;

export function replyToPrepare(
  answer: Answer<InstallationPreparation["prepare"]>,
  root: string,
): Reply {
  switch (answer.kind) {
    case "prepared": {
      const lines = [
        ...(answer.created.length === 0
          ? []
          : [`Criado em \`${root}\`: ${answer.created.join(", ")}.`]),
        ...(answer.kept.length === 0 ? [] : [`Já existia: ${answer.kept.join(", ")}.`]),
        "Preencha `config.yaml` e rode `factory config check`.",
      ];
      return reply(0, lines.join("\n"));
    }
    case "root-too-long":
      return reply(2, rootTooLong(answer.socketBytes));
  }
}

/** Why there is no `config.yaml` to check. The start of a Controller says the same. */
export const configurationNotRead = (
  answer: Extract<NotAccepted, { kind: "missing" | "unreadable" }>,
) => {
  const next = answer.kind === "missing" ? " Rode `factory setup`." : "";
  return `O \`config.yaml\` não pode ser lido: ${answer.reason}.${next}`;
};

function notAccepted(answer: NotAccepted): Reply {
  switch (answer.kind) {
    case "nothing-to-apply":
      return reply(0, "O `config.yaml` é igual à Configuração vigente.");
    case "refused":
      return reply(
        2,
        "O `config.yaml` não pode ser aplicado. Nada mudou.",
        tableOfProblems(answer.problems, inConfiguration),
        tableOfChanges(answer.changes),
      );
    case "missing":
    case "unreadable":
      return reply(2, configurationNotRead(answer));
  }
}

/** What an act with an identity ends in. `isTyped`: the team wrote it, and the answer may be the one that the command already had. */
export function replyToCommand(
  answer: Reply | NotApplied,
  { id, isTyped }: { readonly id: string; readonly isTyped: boolean },
): Reply {
  if (!("kind" in answer)) {
    if (!isTyped) return answer;
    const old = note(
      `Esta é a resposta do comando ${id}, que pode ser de antes. Para dar um comando novo, repita sem \`--id\`.`,
    );
    return { ...answer, blocks: [...answer.blocks, old] };
  }
  switch (answer.kind) {
    case "conflict":
      return reply(
        2,
        `A identidade ${id} já foi usada com outro comando. Nada mudou. Para dar um comando novo, repita sem \`--id\`.`,
      );
    case "stale-epoch":
      return reply(
        2,
        `A identidade ${id} é de antes da última restauração. Nada mudou. Confira a situação e, se ainda quiser, repita sem \`--id\`.`,
      );
  }
}

export function replyToDeclared(declared: Extract<Opened, { kind: "declared" }>): Reply {
  const { archives, answer } = declared;
  switch (answer.kind) {
    case "valid":
      return archives
        ? reply(0, "O `config.yaml` serve a esta Release. Para partir: `factory run`.")
        : reply(
            0,
            "O `config.yaml` pode ser aplicado. Para criar os registros: `factory config apply`.",
          );
    case "refused":
      return notAccepted({ ...answer, changes: [] });
    case "missing":
    case "unreadable":
      return notAccepted(answer);
  }
}

export function replyToCheck(answer: Answer<ConfigurationApplication["check"]>): Reply {
  switch (answer.kind) {
    case "acceptable":
      return reply(
        0,
        "O `config.yaml` pode ser aplicado.",
        tableOfChanges(answer.changes),
        note("Para aplicar: `factory config apply`."),
      );
    case "nothing-to-apply":
    case "refused":
    case "missing":
    case "unreadable":
      return notAccepted(answer);
  }
}

export function replyToApply(
  answer: Answer<ConfigurationApplication["apply"]>,
): Reply | NotApplied {
  switch (answer.kind) {
    case "applied":
      return reply(
        0,
        `Aplicado. A Configuração vigente é a revisão ${answer.revision}.`,
        tableOfChanges(answer.changes),
        note("Para ver a situação: `factory status`."),
      );
    case "nothing-to-apply":
    case "refused":
    case "missing":
    case "unreadable":
      return notAccepted(answer);
    case "conflict":
    case "stale-epoch":
      return answer;
  }
}

export function replyToStop(answer: Answer<InstallationControl["stop"]>): Reply | NotApplied {
  switch (answer.kind) {
    case "stopping":
      return reply(
        0,
        "A parada começou. O Controlador sai quando nada mais estiver rodando e o progresso estiver guardado. Veja o que falta: `factory status`.",
      );
    case "not-running":
      return reply(0, alreadyStopped);
    case "conflict":
    case "stale-epoch":
      return answer;
  }
}

/** By the name of the participant, which no type lists. */
const contexts = new Map([
  ["administration", "Administração"],
  ["definition", "Definição"],
  ["resources", "Recursos"],
  ["execution", "Execução"],
  ["engineering", "Engenharia"],
  ["steering", "Condução"],
]);

const situations: Record<Waiting["answer"], string> = {
  "not-asked": "ainda não respondeu",
  pending: "falta",
  inconclusive: "sem conclusão",
};

const tableOfWaiting = (waiting: readonly Waiting[]) =>
  table(
    ["Contexto", "Situação", "O quê", "O que fazer"],
    waiting.flatMap(({ participant, answer, items, reason }) => {
      const start = [contexts.get(participant) ?? participant, situations[answer]];
      if (items.length === 0) return [[...start, reason, null]];
      return items.map(({ subject, cause, action }) => [...start, `${subject}: ${cause}`, action]);
    }),
  );

const controllerRunning = reply(2, "Pare o Controlador antes: `factory stop`.");

export function replyToClose(
  answer: Answer<InstallationControl["closeRecords"]>,
): Reply | NotApplied {
  switch (answer.kind) {
    case "closed": {
      const lines = answer.unpublished.map(
        (unit) => `factory work ${argumentsOf([unit])} export <pasta>`,
      );
      return reply(
        0,
        "Os registros estão encerrados. O Controlador não parte mais com eles.",
        ...(lines.length === 0
          ? []
          : [
              note(
                "Estes Trabalhos têm commits que nunca foram publicados, ou a Factory não sabe se o envio chegou. Para guardar cada um:",
              ),
              linesToCopy(...lines),
            ]),
      );
    }
    case "pending":
      return reply(3, "Ainda não dá para encerrar. Falta:", tableOfWaiting(answer.waiting));
    case "controller-running":
      return controllerRunning;
    case "conflict":
    case "stale-epoch":
      return answer;
  }
}

export function replyToReopen(
  answer: Answer<InstallationControl["reopenRecords"]>,
): Reply | NotApplied {
  switch (answer.kind) {
    case "reopened":
      return reply(0, "Os registros foram reabertos. Para continuar: `factory run`.");
    case "controller-running":
      return controllerRunning;
    case "conflict":
    case "stale-epoch":
      return answer;
  }
}

export function replyToVerify(
  answer: Answer<ResourceActs["verifyAgain"]>,
  resource: string,
): Reply | NotApplied {
  switch (answer.kind) {
    case "accepted":
      return reply(
        0,
        "A Factory vai ler o provedor de novo. O que não se resolver continua em `factory problem`.",
      );
    case "already-settled":
      return reply(0, "Isso já está resolvido.");
    case "unknown-resource":
      return reply(2, `Não existe o Recurso ${resource}.`);
    case "conflict":
    case "stale-epoch":
      return answer;
  }
}

/** `into`: the whole path. */
export function replyToCopy(answer: Answer<RunSessions["copy"]>, into: string): Reply {
  switch (answer.kind) {
    case "copied":
      return reply(0, `Sessão gravada em ${into}, em JSONL.`);
    case "file-exists":
      return reply(2, `${into} já existe, e a Factory não o substitui.`);
    case "not-a-folder":
      return reply(2, `A pasta de ${into} não existe.`);
    case "not-written":
      return reply(1, `Não deu para gravar em ${into}: ${answer.reason}. Nada foi gravado.`);
    case "unavailable":
      return reply(2, unavailableSessions[answer.code]);
  }
}

const unavailableSessions: Record<
  Extract<Answer<RunSessions["copy"]>, { kind: "unavailable" }>["code"],
  string
> = {
  "session-missing": "Não há essa Sessão.",
  "session-altered": "A Sessão guardada foi alterada, e a Factory não a entrega.",
  "session-unreadable": "A Sessão guardada não pode ser lida.",
};
