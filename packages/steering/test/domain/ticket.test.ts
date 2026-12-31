import { expect, test } from "vitest";
import { noCycle, readingOf } from "../../src/domain/cycle.ts";
import type { Item } from "../../src/domain/ticket/observation.ts";
import { leftOut, newTicket, observed, type Ticket } from "../../src/domain/ticket/ticket.ts";
import { openUnit } from "../open-unit.ts";

const at = (time: string) => `2026-12-26T${time}.000Z`;
const now = at("10:10:00");
const label = "go";
const page = {
  reference: "acme/a#41",
  title: "Title",
  url: "https://github.com/acme/a/issues/41",
  editedAt: null,
  foreignPullRequest: null,
};
const good = {
  kind: "found",
  isOpen: true,
  isInSource: true,
  hasSubIssues: false,
  labels: ["go", "bug"],
} as const;
const seen = (time: string, item: Item = good) => ({
  observation: { kind: "observed", sentAt: at(time), item } as const,
  page,
});
const identity = { source: 1, node: "I_1", number: 41, createdAt: at("09:00:00") };
/** With an open unit, and a reading of 10:00. */
const kept: Ticket = {
  ...newTicket(identity, seen("10:00:00"), label),
  open: openUnit("9f3a1c2e", { label }),
};
const without: Item = { ...good, labels: [] };
const how = { label, now };

test.for<[string, ReturnType<typeof seen>]>([
  ["older", seen("09:59:59", without)],
  ["of the same instant", seen("10:00:00", without)],
  ["newer, and shows the same", seen("10:05:00")],
  ["newer, with the labels in another order", seen("10:05:00", { ...good, labels: ["bug", "go"] })],
])("a reading records nothing when it is %s", ([, reading]) => {
  expect(observed(kept, reading, how)).toBe(kept);
});

test("a withdrawal stays, whatever the readings that come after it, in any order", () => {
  const withdrawn = observed(kept, seen("10:01:00", without), how);
  expect(withdrawn).toMatchObject({ observations: 2, asksToEnter: false });
  const back = observed(withdrawn, seen("10:02:00"), how);
  expect(back).toMatchObject({ observations: 3, asksToEnter: true });
  const closed = observed(back, seen("10:03:00", { ...good, isOpen: false }), how);
  // A slow answer to an older request.
  expect(observed(closed, seen("10:02:30"), how)).toBe(closed);
  for (const ticket of [withdrawn, back, closed])
    expect(ticket.open?.withdrawal?.code).toBe("label-removed");
});

test("what is gone keeps the page of the last reading that found it, also when nobody was asking for it any more", () => {
  const withdrawn = observed(kept, seen("10:01:00", without), how);
  const { observation } = seen("10:02:00", { kind: "gone" });
  expect(observed(withdrawn, { observation, page: null }, how)).toEqual({
    ...withdrawn,
    observation,
    observations: 3,
  });
});

test("one kept in the future gives way to the one of now, and not to one that is older than it was", () => {
  const ahead = { ...kept, observation: seen("13:00:00").observation };
  expect(observed(ahead, seen("10:09:59", without), how).open?.withdrawal?.code).toBe(
    "label-removed",
  );
  expect(observed(ahead, seen("12:59:00", without), { label, now: at("13:00:00") })).toBe(ahead);
});

test.for<[string, Item, string | null, boolean]>([
  ["with the label", good, "GO", true],
  ["with sub-issues, which the entry refuses", { ...good, hasSubIssues: true }, label, true],
  ["without the label", without, label, false],
  ["closed", { ...good, isOpen: false }, label, false],
  ["in another repository", { ...good, isInSource: false }, label, false],
  ["gone", { kind: "gone" }, label, false],
  ["of a source that is not in the Definition", good, null, false],
])("whether it asks to enter: %s", ([, item, wanted, asksToEnter]) => {
  expect(newTicket(identity, seen("10:00:00", item), wanted).asksToEnter).toBe(asksToEnter);
});

test("who stops asking to enter leaves behind what was said of it", () => {
  const evaluation = {
    observation: 1,
    definition: "D1",
    cycle: null,
    at: now,
    refusals: [],
    waits: null,
    trouble: null,
  };
  const refused = { ...kept, open: null, evaluation };
  expect(observed(refused, seen("10:01:00", without), how).evaluation).toBeNull();
  expect(leftOut(refused)).toMatchObject({ asksToEnter: false, evaluation: null });
  const { evaluation: still } = observed(
    refused,
    seen("10:01:00", { ...good, labels: ["go"] }),
    how,
  );
  expect(still).toBe(evaluation);
});

test("a ticket whose source nobody reads is not known", () => {
  expect(readingOf("github:1:7", kept, noCycle, undefined)).toEqual({ kind: "item-unread" });
});
