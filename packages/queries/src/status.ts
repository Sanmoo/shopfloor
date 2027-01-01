import type { ConfigurationView } from "@factory/administration/api/configuration-view";
import type { ControllerState } from "@factory/administration/api/installation-view";
import type { Waiting } from "@factory/administration/api/types";
import type { DefinitionStatus } from "@factory/definition/api/definition-status";
import type { SlotOccupation } from "@factory/resources/api/slot-occupation";
import { facts, table } from "./blocks.ts";
import { howMany, notAnswered, type Found } from "./problems.ts";
import type { Common, Part } from "./screen.ts";
import { refused, sorted, type Tickets } from "./tickets.ts";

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

const slotsOf = ({ total }: Slots) => ["Vagas", `${total.taken} de ${total.limit}`] as const;

/** The oldest reading: one that never was is older than any other. */
function readAtOf({ sources }: Tickets, show: Common["show"]) {
  const instants = sources.map(({ readAt }) => readAt ?? "");
  const [oldest] = instants.toSorted((one, other) => one.localeCompare(other));
  return ["Fontes lidas em", oldest ? show(oldest) : "ainda não"] as const;
}

/** Of the Installation itself. */
function startOf(
  [, , slots, , observed]: Answers,
  { installation, show }: Common,
): readonly Part[] {
  const capacity = [
    ...(slots ? [slotsOf(slots)] : []),
    ...(observed && observed.sources.length > 0 ? [readAtOf(observed, show)] : []),
  ];
  if (!installation) return capacity.length === 0 ? [] : [facts(null, capacity)];
  const { release, controller, closedAt } = installation;
  const canStart = controller.state === "stopped" && closedAt === null;
  return [
    facts(null, [
      ["Release", release],
      ["Controlador", stateOf(controller, show), canStart ? ["factory run"] : []],
      ...(closedAt === null ? [] : [["Registros", `encerrados desde ${show(closedAt)}`] as const]),
      ...capacity,
    ]),
    ...(controller.state === "stopping" ? [tableOfStop(controller.waiting)] : []),
  ];
}

type Configuration = Awaited<ReturnType<ConfigurationView["view"]>>;
type Definition = Awaited<ReturnType<DefinitionStatus["status"]>>;
type Slots = Awaited<ReturnType<SlotOccupation["read"]>>;
type Answers = readonly [
  Configuration | null,
  Definition | null,
  Slots | null,
  Found,
  Tickets | null,
];

const revisionOf = ({ revision }: Configuration) =>
  revision ? `revisão ${revision.number}` : "nenhuma";
const versionOf = ({ applied }: Definition, { show }: Common) =>
  applied ? `${applied.version}, desde ${show(applied.appliedAt)}` : "nenhuma";

/** `next`: the line that solves it, or that tells more. null: there is none. `since`: absent when nobody knows. */
type Row = {
  readonly what: string;
  readonly situation: string;
  readonly since?: string;
  readonly next: string | null;
};

function waitingOfConfiguration({ declared }: Configuration): readonly Row[] {
  // Without a revision, the file is never `applied`.
  if (declared.state === "applied") return [];
  const problem = declared.state === "unreadable" ? "não pode ser lido" : "não foi aplicado";
  const situation = `o \`config.yaml\` ${problem}`;
  return [{ what: "Configuração", situation, next: "factory config check" }];
}

function waitingOfDefinition({ applied, source }: Definition): readonly Row[] {
  const waiting = (situation: string, next: string) => ({ what: "Definição", situation, next });
  return [
    ...(applied ? [] : [waiting("não há Definição aplicada", "factory definition check")]),
    ...(source?.problem
      ? [waiting("a fonte da Definição não pode ser lida", "factory definition")]
      : []),
    ...(applied?.intact === false
      ? [
          waiting(
            "a cópia da Definição aplicada está estragada",
            `factory definition check ${applied.commit}`,
          ),
        ]
      : []),
  ];
}

function waitingOfProblems(found: Found): readonly Row[] {
  const count = howMany(found);
  if (count === 0) return [];
  const situation = `${count} ${count === 1 ? "problema" : "problemas"} na Instalação`;
  return [{ what: "Problemas", situation, next: "factory problem" }];
}

/** The ones that did not enter, the oldest first. */
const waitingOfTickets = (readable: ReturnType<typeof sorted>["readable"]): readonly Row[] =>
  readable
    .flatMap(({ ticket: { reference }, refusals }) =>
      refusals.map((refusal) => ({
        what: reference,
        situation: refused(refusal),
        since: refusal.since,
        next: null,
      })),
    )
    .toSorted((one, other) => one.since.localeCompare(other.since));

function waitingIn(
  [configuration, definition, , found, observed]: Answers,
  { installation, show }: Common,
): readonly Part[] {
  const rows = [
    ...(configuration ? waitingOfConfiguration(configuration) : []),
    ...(definition ? waitingOfDefinition(definition) : []),
  ];
  // Closed records refuse the lines that would solve it.
  const { readable, warnings } = observed ? sorted(observed) : { readable: [], warnings: [] };
  const waiting = [
    ...(installation?.closedAt ? [] : rows),
    ...waitingOfProblems(found),
    ...waitingOfTickets(readable),
  ];
  const missing: readonly Part[] = [
    ...(configuration ? [] : ["Administração" as const]),
    ...(definition ? [] : ["Definição" as const]),
    ...notAnswered(found),
    ...warnings,
    ...(observed ? [] : ["Condução" as const]),
  ];
  // An open Work may wait for one too, and this view does not read it yet.
  const unsure = [...missing, ...readable.filter(({ open }) => open)];
  return [
    table(
      "Espera uma pessoa",
      ["O quê", "Situação", "Desde"],
      waiting.map(({ what, situation, since }) => [what, situation, since ? show(since) : null]),
      {
        main: "Situação",
        // Something may wait in what did not answer.
        empty: unsure.length === 0 ? "Nada espera uma pessoa." : null,
        next: waiting.map(({ next }) => next),
      },
    ),
    ...missing,
  ];
}

const stateOfSlot: Record<Slots["slots"][number]["state"], string> = {
  granted: "em uso",
  ending: "em encerramento",
};

function takenIn([, , slots]: Answers, { show }: Common): readonly Part[] {
  if (!slots) return ["Recursos"];
  return [
    table(
      "Vagas ocupadas",
      ["Para quem", "Provedor", "Situação", "Desde", "O que falta para soltar"],
      slots.slots.map(({ owner, provider, state, since, waiting }) => [
        owner.unit,
        provider,
        stateOfSlot[state],
        show(since),
        waiting.map(({ text }) => text).join(" ") || null,
      ]),
    ),
  ];
}

function inForceIn([configuration, definition]: Answers, common: Common): readonly Part[] {
  const items = [
    ...(configuration ? [["Configuração", revisionOf(configuration)] as const] : []),
    ...(definition ? [["Definição", versionOf(definition, common)] as const] : []),
  ];
  return items.length === 0 ? [] : [facts("Instalação", items)];
}

export const status = (answers: Answers, common: Common): readonly Part[] => [
  ...startOf(answers, common),
  ...waitingIn(answers, common),
  ...takenIn(answers, common),
  ...inForceIn(answers, common),
];
