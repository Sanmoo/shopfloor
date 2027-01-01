import {
  type Binding,
  newTicket,
  type OpenUnit,
  type Ticket,
} from "../src/domain/ticket/ticket.ts";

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

const now = "2026-12-26T10:00:00.000Z";
const item = {
  kind: "found",
  isOpen: true,
  isInSource: true,
  hasSubIssues: false,
  labels: ["go"],
} as const;
const page = {
  reference: "acme/a#41",
  title: "",
  url: "https://github.com/acme/a/issues/41",
  editedAt: null,
  foreignPullRequest: null,
};
/** The ticket 41, with the unit `u1` open. */
export const openTicket = (change: Partial<Binding> = {}): Ticket => ({
  ...newTicket(
    { source: 1, node: "I_1", number: 41, createdAt: now },
    { observation: { kind: "observed", sentAt: now, item }, page },
    "go",
  ),
  cycles: 1,
  open: openUnit("u1", { label: "go", ...change }),
});
