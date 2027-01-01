import type { ConfigurationView } from "@factory/administration/api/configuration-view";
import type { ControllerState } from "@factory/administration/api/installation-view";
import type { Waiting } from "@factory/administration/api/types";
import type { DefinitionStatus } from "@factory/definition/api/definition-status";
import type { SlotOccupation } from "@factory/resources/api/slot-occupation";
import type { WorkStatusCode, WorkSummary } from "@factory/steering/api/work-situation";
import type { Block } from "./api/types.ts";
import { facts, note, table } from "./blocks.ts";
import { howMany, notAnswered, type Found } from "./problems.ts";
import { stopped, type Common, type Part } from "./screen.ts";
import { problemOf, refused, sorted, type Tickets } from "./tickets.ts";
import { damagedWorks, momentOf, nameOf, readableIn, type WorkList } from "./works.ts";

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

/** The oldest first: one that never was is older than any other. */
const byReading = ({ sources }: Tickets) =>
  sources.toSorted((one, other) => (one.readAt ?? "").localeCompare(other.readAt ?? ""));

function readAtOf(observed: Tickets, show: Common["show"]) {
  const oldest = byReading(observed)[0]?.readAt;
  return ["Fontes lidas em", oldest ? show(oldest) : "ainda não"] as const;
}

/** What keeps a source from being read, which would look like one with nothing to do. The view is whole: it is almost always over soon. */
function unreadIn(observed: Tickets | null): readonly Block[] {
  if (!observed) return [];
  const [first, ...others] = byReading(observed).filter((source) => problemOf(source));
  if (!first) return [];
  const which = observed.sources.length === 1 ? "" : `${first.source}: `;
  const noun = others.length === 1 ? "fonte" : "fontes";
  const more = others.length === 0 ? "" : ` (e mais ${others.length} ${noun} com problema)`;
  return [{ kind: "note", tone: "warn", text: `Fontes: ${which}${problemOf(first)}${more}.` }];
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
  ];
}

const stopIn = ({ installation }: Common): readonly Part[] =>
  installation?.controller.state === "stopping"
    ? [tableOfStop(installation.controller.waiting)]
    : [];

type Configuration = Awaited<ReturnType<ConfigurationView["view"]>>;
type Definition = Awaited<ReturnType<DefinitionStatus["status"]>>;
type Slots = Awaited<ReturnType<SlotOccupation["read"]>>;
type Answers = readonly [
  Configuration | null,
  Definition | null,
  Slots | null,
  Found,
  Tickets | null,
  Works,
];
/** `ended`: only the last ones, and more than what is shown: one that is over may still hold a slot, which goes by its name. */
type Works = Readonly<Record<"needsPerson" | "active" | "ended", WorkList>>;

const listed = (list: WorkList) => readableIn(list?.works ?? []);

const revisionOf = ({ revision }: Configuration) =>
  revision ? `revisão ${revision.number}` : "nenhuma";
const versionOf = ({ applied }: Definition, { show }: Common) =>
  applied ? `${applied.version}, desde ${show(applied.appliedAt)}` : "nenhuma";

/** `next`: the line that solves it, or that tells more. null: there is none. `since`: absent when nobody knows. */
type Row = {
  readonly what: string;
  readonly situation: string;
  readonly since?: string;
  readonly next: string | readonly string[] | null;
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

const byAge = (one: { readonly openedAt: string }, other: { readonly openedAt: string }) =>
  one.openedAt.localeCompare(other.openedAt);

/** `line`: of its ticket. */
function waitingOfNotice(notices: WorkSummary["notices"], line: string): Omit<Row, "what"> | null {
  const [oldest, ...others] = notices.filter(({ who }) => who !== "nobody").toSorted(byAge);
  if (!oldest) return null;
  const { notice, title, openedAt, acts } = oldest;
  const count = others.length;
  const more = count === 0 ? "" : ` (e mais ${count} ${count === 1 ? "Aviso" : "Avisos"})`;
  const situation = `${notice ? `${notice}: ` : ""}${title}${more}`;
  return { situation, since: openedAt, next: acts[0] ?? line };
}

/** Of one that somebody interrupted, or whose pull request waits for the review. */
function waitingOfState(
  { status, pullRequest }: WorkSummary,
  line: string,
  isStopping: boolean,
): Omit<Row, "what"> {
  const { code, text, since } = status;
  // A Controller that is stopping refuses it.
  if (code === "interrupted")
    return { situation: text, since, next: isStopping ? line : `${line} resume` };
  if (!pullRequest) return { situation: text, since, next: line };
  // It waits for the review, or something is wrong with the pull request or with its reading.
  const situation = text.replace("PR", `PR #${pullRequest.number}`);
  return { situation, since, next: pullRequest.url };
}

/** The first reason that fits is the one that holds it. */
function waitingOfWork(work: WorkSummary, isStopping: boolean): Row {
  const { ticket, cycle, retainedSince } = work;
  const line = `factory ticket '${ticket.reference}'`;
  const retained = retainedSince !== null && {
    situation: "encerrado, com progresso por guardar: segura a Vaga",
    since: retainedSince,
    next: [`${line} check`, `${line} w${cycle} discard`],
  };
  const why =
    retained || waitingOfNotice(work.notices, line) || waitingOfState(work, line, isStopping);
  return { what: nameOf(work), ...why };
}

/** The ones that did not enter, the oldest first. */
const refusalsIn = (observed: Tickets | null) =>
  (observed ? sorted(observed).readable : [])
    .flatMap(({ ticket: { reference }, refusals }) =>
      refusals.map((refusal) => ({ reference, ...refusal })),
    )
    .toSorted((one, other) => one.since.localeCompare(other.since));

/** Who did not answer, and the records that nobody can read: something may wait there too. */
function unknownIn(
  [configuration, definition, slots, found, observed, works]: Answers,
  isKnown: boolean,
) {
  const lists = Object.values(works);
  const parts: readonly Part[] = [
    ...(configuration && isKnown ? [] : ["Administração" as const]),
    ...(definition ? [] : ["Definição" as const]),
    ...(slots ? [] : ["Recursos" as const]),
    ...notAnswered(found),
    ...(observed ? sorted(observed).warnings : []),
    ...damagedWorks(lists.flatMap((list) => list?.works ?? [])),
    ...(observed && !lists.includes(null) ? [] : ["Condução" as const]),
  ];
  return parts;
}

function waitingIn(answers: Answers, { installation, isKnown, show }: Common): readonly Part[] {
  const [configuration, definition, , found, observed, works] = answers;
  const rows = [
    ...(configuration ? waitingOfConfiguration(configuration) : []),
    ...(definition ? waitingOfDefinition(definition) : []),
  ];
  const isStopping = installation?.controller.state === "stopping";
  const waiting = [
    // Closed records refuse the lines that would solve it.
    ...(installation?.closedAt ? [] : rows),
    ...waitingOfProblems(found),
    ...listed(works.needsPerson).map((work) => waitingOfWork(work, isStopping)),
  ];
  const refusals = refusalsIn(observed);
  const unknown = unknownIn(answers, isKnown);
  const heading = "Espera uma pessoa";
  return [
    table(
      heading,
      ["O quê", "Situação", "Desde"],
      waiting.map(({ what, situation, since }) => [what, situation, since ? show(since) : null]),
      {
        main: "Situação",
        empty: refusals.length + unknown.length === 0 ? "Nada espera uma pessoa." : null,
        next: waiting.map(({ next }) => next),
      },
    ),
    // Apart: a reason is a whole paragraph, and would push the others out of their columns.
    table(
      waiting.length === 0 ? heading : null,
      ["Ticket recusado", "Desde", "Motivo"],
      refusals.map((refusal) => [refusal.reference, show(refusal.since), refused(refusal)]),
    ),
    // Last: above a long list, nobody would see that it is not whole, nor that nothing moves or enters.
    ...unreadIn(observed),
    ...(installation?.controller.state === "stopped" ? [stopped] : []),
    ...unknown,
  ];
}

const stateOfSlot: Record<Slots["slots"][number]["state"], string> = {
  granted: "em uso",
  ending: "em encerramento",
};

const goingOn: readonly WorkStatusCode[] = ["running", "canceling"];
const isGoingOn = ({ status }: WorkSummary) => goingOn.includes(status.code);
/** More than that would push away what matters. */
const shownOfQueue = 10;
const shownOfEnded = 3;

function takenIn([, , slots, , , works]: Answers, { show }: Common): readonly Part[] {
  const known = Object.values(works).flatMap(listed);
  const nameOfOwner = (unit: string) => {
    const work = known.find((one) => one.unit === unit);
    return work ? nameOf(work) : unit;
  };
  // Another table already says that a Work at work has its slot.
  const atWork = new Set(
    listed(works.active)
      .filter(isGoingOn)
      .map(({ unit }) => unit),
  );
  const told = (slots?.slots ?? []).filter(
    ({ owner, state }) => state === "ending" || !atWork.has(owner.unit),
  );
  return [
    table(
      "Vagas ocupadas",
      ["Para quem", "Provedor", "Situação", "Desde", "O que falta para soltar"],
      told.map(({ owner, provider, state, since, waiting }) => [
        nameOfOwner(owner.unit),
        provider,
        stateOfSlot[state],
        show(since),
        waiting.map(({ text }) => text).join(" ") || null,
      ]),
    ),
  ];
}

function worksIn(answers: Answers, common: Common): readonly Part[] {
  const [, , , , , works] = answers;
  const waiting = new Set(listed(works.needsPerson).map(({ unit }) => unit));
  const active = listed(works.active);
  const queue = active.filter((work) => !isGoingOn(work) && !waiting.has(work.unit));
  const left = queue.length - shownOfQueue;
  const ended = listed(works.ended);
  const rowsOf = (all: readonly WorkSummary[]) =>
    all.map((work) => [nameOf(work), ...momentOf(work, common.show)]);
  return [
    table("Encerrados", ["O quê", "Desfecho", "Fim"], rowsOf(ended.slice(0, shownOfEnded)), {
      main: "Desfecho",
    }),
    ...(ended.length > shownOfEnded ? [note("Para ver todos: `factory work --ended`.")] : []),
    ...takenIn(answers, common),
    table(
      "Na fila ou esperando",
      ["O quê", "Situação", "Desde"],
      rowsOf(queue.slice(0, shownOfQueue)),
      { main: "Situação" },
    ),
    ...(left > 0 ? [note(`E mais ${left}. Para ver todos: \`factory work\`.`)] : []),
    table("Em andamento", ["O quê", "Situação", "Desde"], rowsOf(active.filter(isGoingOn)), {
      main: "Situação",
    }),
  ];
}

function inForceIn([configuration, definition]: Answers, common: Common): readonly Part[] {
  const items = [
    ...(configuration ? [["Configuração", revisionOf(configuration)] as const] : []),
    ...(definition ? [["Definição", versionOf(definition, common)] as const] : []),
  ];
  return items.length === 0 ? [] : [facts("Instalação", items)];
}

/** A terminal stops at the end of what it shows: the more something matters now, the closer it is to it. */
export const status = (answers: Answers, common: Common): readonly Part[] => [
  ...startOf(answers, common),
  ...inForceIn(answers, common),
  ...worksIn(answers, common),
  ...stopIn(common),
  ...waitingIn(answers, common),
];
