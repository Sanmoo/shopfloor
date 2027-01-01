import type { Binding, OpenUnit } from "../src/domain/ticket/ticket.ts";

/** What an entry fixed, for the tests that do not care how. */
export const openUnit = (unit: string, change: Partial<Binding> = {}): OpenUnit => ({
  unit,
  cycle: 1,
  sequence: 1,
  binding: {
    definition: `acme/factory-definition@${"1".repeat(40)}`,
    commit: "1".repeat(40),
    target: "a",
    repository: "acme/a",
    base: "main",
    environment: { from: "target" },
    process: "standard",
    limits: { minutes: 240, costMicroUsd: 30_000_000 },
    allowedDestinations: null,
    label: "ready-for-agent",
    ticketSlug: "41",
    footer: "Closes acme/a#41",
    ...change,
  },
  request: {
    digest: "0".repeat(64),
    title: "Preço errado",
    length: 1,
    cuts: { body: null, newestComment: null, comments: 0 },
    readAt: "2026-12-26T10:00:00.000Z",
  },
  withdrawal: null,
});
