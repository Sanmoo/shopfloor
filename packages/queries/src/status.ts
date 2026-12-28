import type { ConfigurationView } from "@factory/administration/api/configuration-view";
import type { ControllerState } from "@factory/administration/api/installation-view";
import type { Waiting } from "@factory/administration/api/types";
import { facts, table } from "./blocks.ts";
import type { Common, Part } from "./screen.ts";

function stateOf(controller: ControllerState, show: Common["show"]): string {
  switch (controller.state) {
    case "running":
      return `rodando desde ${show(controller.since)}`;
    case "stopping":
      return `parando desde ${show(controller.since)}`;
    case "stopped":
      switch (controller.end) {
        case "confirmed":
          // Only a crash hides when it was.
          return `parado desde ${show(controller.at!)}`;
        case "crash":
          return "parado: caiu na última vez";
        case null:
          return "nunca partiu";
      }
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

const tableOfStop = (waiting: readonly Waiting[]) =>
  table(
    "Parada",
    ["Contexto", "Situação", "O quê", "O que fazer"],
    waiting.flatMap(({ participant, answer, items, reason }) => {
      const start = [contexts.get(participant) ?? participant, situations[answer]];
      if (items.length === 0) return [[...start, reason, null]];
      return items.map(({ subject, cause, action }) => [...start, `${subject}: ${cause}`, action]);
    }),
  );

/** Of the Installation itself. */
function startOf({ installation, show }: Common): readonly Part[] {
  if (!installation) return [];
  const { release, controller, closedAt } = installation;
  const canStart = controller.state === "stopped" && closedAt === null;
  return [
    facts(null, [
      ["Release", release],
      ["Controlador", stateOf(controller, show), canStart ? ["factory run"] : []],
      ...(closedAt === null ? [] : [["Registros", `encerrados desde ${show(closedAt)}`] as const]),
    ]),
    ...(controller.state === "stopping" ? [tableOfStop(controller.waiting)] : []),
  ];
}

export function status(
  configuration: Awaited<ReturnType<ConfigurationView["view"]>> | null,
  common: Common,
): readonly Part[] {
  const start = startOf(common);
  if (!configuration) return [...start, null];

  const { revision, declared } = configuration;
  const problem = declared.state === "unreadable" ? "não pode ser lido" : "não foi aplicado";
  // Without a revision, the file is never `applied`. Closed records do not take another Configuration.
  const waits = declared.state !== "applied" && !common.installation?.closedAt;
  return [
    ...start,
    table(
      "Espera uma pessoa",
      ["O quê", "Situação", "Desde"],
      waits ? [["Configuração", `o \`config.yaml\` ${problem}`, null]] : [],
      { empty: "Nada espera uma pessoa.", next: ["factory config check"] },
    ),
    facts("Instalação", [["Configuração", revision ? `revisão ${revision.number}` : "nenhuma"]]),
  ];
}
