import { administrationFailuresStandIn } from "@factory/administration/api-test/administration-failures";
import { configurationViewStandIn } from "@factory/administration/api-test/configuration-view";
import { installationViewStandIn } from "@factory/administration/api-test/installation-view";
import { providerUsageStandIn } from "@factory/administration/api-test/provider-usage";
import { timeZoneStandIn } from "@factory/administration/api-test/time-zone";
import { definitionStatusStandIn } from "@factory/definition/api-test/definition-status";
import {
  changeSituationStandIn,
  sampleChange,
} from "@factory/engineering/api-test/change-situation";
import {
  readinessSituationStandIn,
  sampleReadiness,
} from "@factory/engineering/api-test/readiness-situation";
import { engineeringFailuresStandIn } from "@factory/engineering/api-test/engineering-failures";
import { executionFailuresStandIn } from "@factory/execution/api-test/execution-failures";
import { runHistoryStandIn, sampleHistory } from "@factory/execution/api-test/run-history";
import { runSituationStandIn } from "@factory/execution/api-test/run-situation";
import { imageListStandIn } from "@factory/resources/api-test/image-list";
import { ownerResourcesStandIn } from "@factory/resources/api-test/owner-resources";
import { resourceAttentionStandIn } from "@factory/resources/api-test/resource-attention";
import { resourceFailuresStandIn } from "@factory/resources/api-test/resource-failures";
import { slotOccupationStandIn } from "@factory/resources/api-test/slot-occupation";
import { steeringFailuresStandIn } from "@factory/steering/api-test/steering-failures";
import { sampleTicket, ticketSituationStandIn } from "@factory/steering/api-test/ticket-situation";
import {
  sampleUnit,
  sampleWork,
  sampleWorks,
  workSituationStandIn,
} from "@factory/steering/api-test/work-situation";
import type { Block, Cell } from "../src/api/types.ts";
import { createQueries } from "../src/module.ts";

type Deps = Parameters<typeof createQueries>[0];

export const c1 = "1".repeat(40);
export const c2 = "2".repeat(40);

/** An Installation whose Controller runs, in São Paulo, and that knows the ticket of the sample, without an open Work. What the others know of its Work is also there. `views`: with what `broken` puts in the place of a contract. */
export function installation() {
  const contracts = {
    administrationFailures: administrationFailuresStandIn(),
    installationView: installationViewStandIn(),
    configurationView: configurationViewStandIn(),
    providerUsage: providerUsageStandIn(),
    timeZone: timeZoneStandIn(),
    definitionStatus: definitionStatusStandIn(),
    slotOccupation: slotOccupationStandIn(),
    imageList: imageListStandIn(),
    resourceAttention: resourceAttentionStandIn(),
    resourceFailures: resourceFailuresStandIn(),
    executionFailures: executionFailuresStandIn(),
    steeringFailures: steeringFailuresStandIn(),
    engineeringFailures: engineeringFailuresStandIn(),
    ticketSituation: ticketSituationStandIn(),
    runSituation: runSituationStandIn(),
    runHistory: runHistoryStandIn(),
    ownerResources: ownerResourcesStandIn(),
    changeSituation: changeSituationStandIn(),
    readinessSituation: readinessSituationStandIn(),
    workSituation: workSituationStandIn(),
  };
  contracts.ticketSituation.tickets = [sampleTicket({ openUnit: null })];
  contracts.workSituation.kept.set(sampleUnit, sampleWork());
  contracts.runHistory.kept.set(sampleUnit, [sampleHistory[0]!]);
  contracts.changeSituation.kept.set(sampleUnit, sampleChange());
  contracts.readinessSituation.kept.set(sampleUnit, sampleReadiness());
  contracts.installationView.controller = {
    state: "running",
    since: "2026-12-26T01:12:00.000Z",
  };
  contracts.timeZone.values = { timeZone: "America/Sao_Paulo" };
  contracts.configurationView.viewed = {
    kind: "read",
    revision: { number: 2, at: "2026-12-26T10:00:00.000Z", author: "ana" },
    items: [
      { path: "definition.branch", value: "main", isDefault: false },
      { path: "piRetries", value: "5", isDefault: true },
    ],
    declared: { state: "applied" },
  };
  contracts.definitionStatus.applied = {
    version: `acme/factory-definition@${c1}`,
    commit: c1,
    appliedAt: "2026-12-26T10:00:00.000Z",
    author: "ana",
    intact: true,
  };
  contracts.definitionStatus.source = {
    source: "acme/factory-definition",
    triedAt: "2026-12-26T10:00:00.000Z",
    commit: c1,
    problem: null,
    lastReadAt: "2026-12-26T10:00:00.000Z",
  };
  const logged: unknown[] = [];
  const log = (entry: unknown) => void logged.push(entry);
  const queries = (broken: Partial<Deps> = {}) => createQueries({ log, ...contracts, ...broken });
  const views = (broken?: Partial<Deps>) => queries(broken).views;
  return { ...contracts, logged, queries, views };
}

/** The same one, with the Works of the sample. */
export function gathered() {
  const contracts = installation();
  Object.assign(contracts.workSituation.lists, sampleWorks);
  return contracts;
}

export const cause = new Error("broken");
const fail = () => Promise.reject(cause);
/** Each one in the place of a contract that does not answer. */
export const failing = {
  "installation-view.view": { installationView: { view: fail } },
  "time-zone.current": { timeZone: { current: fail } },
  "configuration-view.view": { configurationView: { view: fail, revisions: fail } },
  "configuration-view.revisions": { configurationView: { view: fail, revisions: fail } },
  "definition-status.status": { definitionStatus: { status: fail, history: fail } },
  "definition-status.history": { definitionStatus: { status: fail, history: fail } },
  "provider-usage.view": { providerUsage: { view: fail } },
  "administration-failures.list": { administrationFailures: { list: fail } },
  "slot-occupation.read": { slotOccupation: { read: fail } },
  "image-list.list": { imageList: { list: fail } },
  "resource-attention.list": { resourceAttention: { list: fail } },
  "resource-failures.list": { resourceFailures: { list: fail } },
  "execution-failures.list": { executionFailures: { list: fail } },
  "engineering-failures.list": { engineeringFailures: { list: fail } },
  "steering-failures.list": { steeringFailures: { list: fail } },
  "ticket-situation.list": { ticketSituation: { read: fail, list: fail } },
  "ticket-situation.read": { ticketSituation: { read: fail, list: fail } },
  "work-situation.list": { workSituation: { read: fail, list: fail } },
  "work-situation.read": { workSituation: { read: fail, list: fail } },
  "change-situation.read": { changeSituation: { read: fail } },
  "readiness-situation.read": { readinessSituation: { read: fail } },
  "owner-resources.read": { ownerResources: { read: fail } },
  "run-situation.read": { runSituation: { read: fail } },
  "run-history.read": { runHistory: { read: fail } },
} satisfies Record<string, Partial<Deps>>;

const cell = (text: string): Cell => ({ text, link: null });

export const note = (text: string): Block => ({ kind: "note", tone: "plain", text });
export const stopped = note("O Controlador está parado. Isto é o que estava gravado.");
export const unavailable = (context = "Administração"): Block => ({
  kind: "note",
  tone: "warn",
  text: `${context}: indisponível agora. A causa está no registro do Controlador ou, com ele parado, na saída de erro.`,
});
/** `next`: below each item, by its label. */
export const facts = (
  heading: string | null,
  items: Record<string, string | Cell>,
  next: Record<string, readonly string[]> = {},
): Block => ({
  kind: "facts",
  heading,
  items: Object.entries(items).map(([label, value]) => ({
    label,
    value: typeof value === "string" ? cell(value) : value,
    next: next[label] ?? [],
  })),
});
export const damaged = (text: string): Block => ({ kind: "note", tone: "bad", text });
/** `next`: what is below each row, or null. */
export const table = (
  heading: string | null,
  columns: readonly string[],
  rows: readonly (readonly string[])[],
  {
    empty = null,
    next = [],
    main,
  }: {
    empty?: string | null;
    next?: readonly (string | readonly string[] | null)[];
    main?: string;
  } = {},
): Block => ({
  kind: "table",
  heading,
  columns,
  main,
  rows: rows.map((cells, index) => ({
    cells: cells.map(cell),
    next: [next[index] ?? []].flat(),
  })),
  empty,
});

export const waiting = ["O quê", "Situação", "Desde"];
export const nothingWaits = table("Espera uma pessoa", waiting, [], {
  main: "Situação",
  empty: "Nada espera uma pessoa.",
});
