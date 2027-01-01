import { expect, test } from "vitest";
import { answered, given } from "../../src/domain/ticket/commands.ts";
import { withEffect } from "../../src/domain/ticket/effects.ts";
import { attempted } from "../../src/domain/ticket/effect.ts";
import { evaluated, nothingToEvaluate } from "../../src/domain/ticket/entry.ts";
import { type Heard, outcomeHeard } from "../../src/domain/ticket/outcome.ts";
import type { Ticket } from "../../src/domain/ticket/ticket.ts";
import { openTicket, openUnit } from "../open-unit.ts";

const now = "2026-12-26T10:00:00.000Z";
const ticket: Ticket = { ...openTicket(), open: null, cycles: 0 };
const holding = (unit: string, cycle: number, kept: Ticket = ticket): Ticket => ({
  ...kept,
  cycles: cycle,
  open: { ...openUnit(unit, { label: "go" }), cycle },
});
const first = holding("u1", 1);
const urlOf = (number: number) => `https://github.com/acme/a/pull/${number}`;
const pullRequest = {
  number: 7,
  url: urlOf(7),
  branch: "factory/41-u1",
  isOpen: true,
  merge: null,
};
const canceled: Heard = {
  unit: "u1",
  cycle: 1,
  kind: "canceled",
  cause: { code: "label-removed", text: "one" },
  pullRequest,
  code: "whole",
  risk: null,
  nextLabel: "now",
};
const delivered: Heard = { ...canceled, kind: "delivered" };
const second = { unit: "u2", cycle: 2, pullRequest: { ...pullRequest, number: 8, url: urlOf(8) } };

let drawn = 0;
const hear = (kept: Ticket, heard: Heard) =>
  outcomeHeard(kept, heard, { draw: () => `marker${(drawn += 1)}`, now });
const typesOf = ({ effects }: Ticket) => effects.map(({ intention }) => intention.type);

test("the end of the unit and what removes its label are one thing, and the same again changes nothing", () => {
  const next = hear(first, canceled);
  expect(next).toMatchObject({ open: null, delivered: null });
  expect(typesOf(next)).toEqual(["admission-label", "cancellation"]);
  expect(next.effects.map(({ intention }) => intention)).toMatchObject([
    { label: "go" },
    {
      unit: "u1",
      cycle: 1,
      cause: { code: "label-removed" },
      label: "go",
      nextLabel: "now",
      pullRequest: { number: 7, isOpen: true },
      code: "whole",
    },
  ]);
  expect(hear(next, canceled)).toEqual(next);
  // Another one entered in the meantime.
  const later = holding("u2", 2, next);
  expect(hear(later, canceled)).toEqual(later);
});

test("a ticket that left the source does not read anything", () => {
  const cause = { code: "out-of-source", text: "one" };
  expect(typesOf(hear(first, { ...canceled, cause }))).toEqual(["admission-label"]);
});

test("whatever canceled it, the comment knows whether the ticket is closed: then, the label alone admits nobody", () => {
  const item = { ...ticket.observation.item, isOpen: false } as Ticket["observation"]["item"];
  const observation = { ...ticket.observation, item };
  for (const [kept, isTicketClosed] of [
    [first, false],
    [{ ...first, observation }, true],
  ] as const)
    expect(hear(kept, canceled).effects[1]!.intention).toMatchObject({ isTicketClosed });
});

test("a delivery closes the issue, and refuses whatever asks to enter", () => {
  const basis = { observation: 1, definition: "d", cycle: null, at: now };
  const refused = evaluated(first, nothingToEvaluate, basis);
  const next = hear(refused, delivered);
  expect(next).toMatchObject({
    open: null,
    delivered: { cycle: 1, url: urlOf(7) },
    evaluation: null,
  });
  expect(typesOf(next)).toEqual(["admission-label", "close"]);
  expect(hear(next, delivered)).toEqual(next);
});

test("delivered after it ended, the ticket does not say that it was canceled, if that did not go out", () => {
  const before = hear(first, canceled);
  const next = hear(before, delivered);
  expect(typesOf(next)).toEqual(["admission-label", "close"]);
  // Also one that may have left: nobody has to confirm it any more.
  const sent = withEffect(before, attempted(before.effects[1]!, now));
  expect(typesOf(hear(sent, delivered))).toEqual(["admission-label", "close"]);
});

test("something of a delivered one is only in a sandbox: the team reads it once", () => {
  const cause = { code: "sandbox-silent", text: "o ambiente não responde" };
  const risk = { cause, atRisk: [], dataMissing: true };
  const said = { type: "left-at-risk", unit: "u1", cycle: 1, pullRequest: 7, risk };
  const before = hear(first, canceled);
  for (const kept of [first, before, holding("u2", 2, { ...before, effects: [] })]) {
    const next = hear(kept, { ...delivered, risk });
    expect(next.effects.map(({ intention }) => intention)).toContainEqual(said);
    expect(hear(next, { ...delivered, risk }).effects).toEqual(next.effects);
  }
  // The comment of a cancellation says it already.
  const [, comment] = hear(first, { ...canceled, risk }).effects;
  expect(comment!.intention).toMatchObject({ type: "cancellation", isAtRisk: true });
});

test("the first one is delivered during the second: the issue is closed once, when the second ends", () => {
  const between = { ...hear(first, canceled), effects: [] };
  const during = hear(holding("u2", 2, between), delivered);
  expect(during).toMatchObject({ open: { unit: "u2" }, delivered: { cycle: 1 }, effects: [] });
  // Whatever canceled it, this is what the team has to know.
  const last = hear(during, { ...canceled, ...second });
  expect(last.open).toBeNull();
  expect(typesOf(last)).toEqual(["admission-label", "cancellation", "close"]);
  expect(last.effects[1]!.intention).toMatchObject({
    cycle: 2,
    cause: { code: "delivered-elsewhere", cycle: 1, pullRequestUrl: urlOf(7) },
    pullRequest: { number: 8 },
  });
  // The second one is merged too.
  const both = hear({ ...last, effects: [] }, { ...delivered, ...second });
  expect(both).toMatchObject({ delivered: { cycle: 1 }, effects: [] });
});

test.for([
  [canceled, "O Trabalho w1 foi cancelado."],
  [delivered, "O PR #7 foi integrado, e o Trabalho w1 conta como entregue."],
] as const)("who canceled the Work hears how it ended: $0.kind", ([heard, text]) => {
  const asks = { kind: "read", act: { type: "cancel" } } as const;
  const cancel = (id: string) => ({ id, by: "ana", at: now, text: "cancel", asks });
  const waiting = answered(given(first, cancel("1-a")), "1-a", "pending");
  const next = hear(given(waiting, cancel("1-b")), heard);
  expect(next.commands.map(({ answer }) => answer)).toEqual([
    { kind: "accepted", text },
    // Nobody decided this one yet.
    null,
  ]);
  // The end of another unit is not what they wait for.
  expect(hear(given(waiting, cancel("1-b")), { ...heard, unit: "u0" }).commands[0]!.answer).toBe(
    "pending",
  );
});
