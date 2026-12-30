import { expect, test } from "vitest";
import {
  authorizationOf,
  type Item,
  latest,
  type Observation,
  type Reading,
} from "../../src/domain/ticket/observation.ts";

const sentAt = "2026-12-26T10:00:00.000Z";
const label = "factory:implement";
const good = {
  kind: "found",
  isOpen: true,
  isInSource: true,
  hasSubIssues: false,
  labels: ["bug", label],
} as const;
const seen = (item: Item): Reading => ({ kind: "observed", sentAt, item });

const closed = { code: "ticket-closed", text: "o Ticket foi fechado" };
const outOfSource = { code: "out-of-source", text: "o Ticket saiu da fonte ou foi apagado" };
const subIssues = { code: "has-sub-issues", text: "o Ticket ganhou sub-issues" };
const labelRemoved = {
  code: "label-removed",
  text: "a label `factory:implement` foi retirada",
};

test.for<[what: string, Item]>([
  ["open, in the source, without sub-issues, with the label", good],
  ["the label in other cases", { ...good, labels: ["Factory:IMPLEMENT"] }],
])("authorized: %s", ([, item]) => {
  expect(authorizationOf(seen(item), label)).toEqual({ state: "authorized", fact: null });
});

test.for<[what: string, Item, fact: object]>([
  ["without the label", { ...good, labels: ["bug"] }, labelRemoved],
  ["with no label at all", { ...good, labels: [] }, labelRemoved],
  ["only with a longer label", { ...good, labels: [`${label}-later`] }, labelRemoved],
  ["closed", { ...good, isOpen: false }, closed],
  ["with sub-issues", { ...good, hasSubIssues: true }, subIssues],
  ["in another repository", { ...good, isInSource: false }, outOfSource],
  ["gone", { kind: "gone" }, outOfSource],
  // Two causes together.
  ["closed, without the label", { ...good, isOpen: false, labels: [] }, closed],
  ["closed, with sub-issues", { ...good, isOpen: false, hasSubIssues: true }, closed],
  ["closed, in another repository", { ...good, isOpen: false, isInSource: false }, closed],
  [
    "in another repository, without the label",
    { ...good, isInSource: false, labels: [] },
    outOfSource,
  ],
  [
    "in another repository, with sub-issues",
    { ...good, isInSource: false, hasSubIssues: true },
    outOfSource,
  ],
  ["with sub-issues, without the label", { ...good, hasSubIssues: true, labels: [] }, subIssues],
])("withdrawn: %s", ([, item, fact]) => {
  expect(authorizationOf(seen(item), label)).toEqual({ state: "withdrawn", fact });
});

test.for<[Reading, text: string]>([
  [{ kind: "item-unread" }, "o GitHub não respondeu sobre este Ticket"],
  [
    { kind: "batch-failed", retryAt: "2026-12-26T10:07:00.000Z" },
    "a última leitura do GitHub falhou; nova tentativa em 2026-12-26 10:07 UTC",
  ],
  [
    { kind: "rate-limited", until: "2026-12-26T10:30:00.000Z" },
    "o GitHub limitou as chamadas até 2026-12-26 10:30 UTC",
  ],
])("inconclusive: %o", ([reading, text]) => {
  expect(authorizationOf(reading, label)).toEqual({
    state: "inconclusive",
    fact: { code: reading.kind, text },
  });
});

test("the label of the binding counts, also when the applied Definition already has another name", () => {
  const item = { ...good, labels: ["implement"] };
  expect(authorizationOf(seen(item), "implement").state).toBe("authorized");
  expect(authorizationOf(seen(item), "Implement").state).toBe("authorized");
  expect(authorizationOf(seen(item), "factory").state).toBe("withdrawn");
});

test.for([
  ["does not end the code around it", "a`b", "ab"],
  ["is cut at 200 characters", "a".repeat(201), "a".repeat(200)],
] as const)("the name of a label %s", ([, name, shown]) => {
  const { fact } = authorizationOf(seen({ ...good, labels: [] }), name);
  expect(fact?.text).toBe(`a label \`${shown}\` foi retirada`);
});

test("of two observations, the one sent later counts, whatever the order they arrive in", () => {
  const kept: Observation = { kind: "observed", sentAt, item: good };
  const without: Item = { ...good, labels: [] };
  const older = { ...kept, sentAt: "2026-12-26T09:59:59.999Z", item: without };
  const newer = { ...kept, sentAt: "2026-12-26T10:00:00.001Z", item: without };

  expect(latest(kept, older)).toBe(kept);
  expect(latest(kept, { ...older, sentAt })).toBe(kept);
  expect(latest(kept, newer)).toBe(newer);
  expect(latest(newer, kept)).toBe(newer);
});
