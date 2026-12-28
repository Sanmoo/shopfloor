import { configurationViewStandIn } from "@factory/administration/api-test/configuration-view";
import { installationViewStandIn } from "@factory/administration/api-test/installation-view";
import { providerUsageStandIn } from "@factory/administration/api-test/provider-usage";
import { timeZoneStandIn } from "@factory/administration/api-test/time-zone";
import type { Block, Cell } from "../src/api/types.ts";
import { createQueries } from "../src/module.ts";

type Deps = Parameters<typeof createQueries>[0];

/** An Installation whose Controller runs, in São Paulo. `views`: with what `broken` puts in the place of a contract. */
export function installation() {
  const administration = {
    installationView: installationViewStandIn(),
    configurationView: configurationViewStandIn(),
    providerUsage: providerUsageStandIn(),
    timeZone: timeZoneStandIn(),
  };
  administration.installationView.controller = {
    state: "running",
    since: "2026-12-26T01:12:00.000Z",
  };
  administration.timeZone.values = { timeZone: "America/Sao_Paulo" };
  administration.configurationView.viewed = {
    kind: "read",
    revision: { number: 2, at: "2026-12-26T10:00:00.000Z", author: "ana" },
    items: [
      { path: "definition.branch", value: "main", isDefault: false },
      { path: "piRetries", value: "5", isDefault: true },
    ],
    declared: { state: "applied" },
  };
  const logged: unknown[] = [];
  const log = (entry: unknown) => void logged.push(entry);
  const views = (broken: Partial<Deps> = {}) =>
    createQueries({ log, ...administration, ...broken }).views;
  return { ...administration, logged, views };
}

export const cause = new Error("broken");
const fail = () => Promise.reject(cause);
/** Each one in the place of a contract that does not answer. */
export const failing = {
  "installation-view.view": { installationView: { view: fail } },
  "time-zone.current": { timeZone: { current: fail } },
  "configuration-view.view": { configurationView: { view: fail, revisions: fail } },
  "configuration-view.revisions": { configurationView: { view: fail, revisions: fail } },
  "provider-usage.view": { providerUsage: { view: fail } },
} satisfies Record<string, Partial<Deps>>;

const cell = (text: string): Cell => ({ text, link: null });

export const note = (text: string): Block => ({ kind: "note", tone: "plain", text });
export const stopped = note("O Controlador está parado. Isto é o que estava gravado.");
export const unavailable: Block = {
  kind: "note",
  tone: "warn",
  text: "Administração: indisponível agora. A causa está no registro do Controlador ou, com ele parado, na saída de erro.",
};
/** `next`: below each item, by its label. */
export const facts = (
  heading: string | null,
  items: Record<string, string>,
  next: Record<string, readonly string[]> = {},
): Block => ({
  kind: "facts",
  heading,
  items: Object.entries(items).map(([label, value]) => ({
    label,
    value: cell(value),
    next: next[label] ?? [],
  })),
});
/** `next`: below each row. */
export const table = (
  heading: string | null,
  columns: readonly string[],
  rows: readonly (readonly string[])[],
  { empty = null, next = [] }: { empty?: string | null; next?: readonly string[] } = {},
): Block => ({
  kind: "table",
  heading,
  columns,
  rows: rows.map((cells) => ({ cells: cells.map(cell), next })),
  empty,
});
