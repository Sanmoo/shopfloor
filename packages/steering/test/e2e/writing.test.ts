import { failures } from "@factory/shared/work-loop";
import { expect, test, vi } from "vitest";
import { ticketsIn } from "../../src/adapters/records.ts";
import type { Intention } from "../../src/domain/ticket/effect.ts";
import { owing } from "../../src/domain/ticket/effects.ts";
import { at, idOf, label } from "../application/installation.ts";
import { factory } from "../doubles/github.ts";
import { steeringFor } from "./steering.ts";

const claimOf = (unit: string): Intention => ({
  type: "claim",
  cycle: 1,
  unit,
  readAt: at("10:00:00"),
  label,
});
const strangeLabel = "Área: api/v2";
const removal = { type: "admission-label", label: strangeLabel.toLowerCase() } as const;
const close = { type: "close" } as const;
const person = { __typename: "User", login: "factory[bot]" };

/** The ticket 41 with an open unit, after the first cycle, and what the module writes from then on. */
async function admitted(t: Parameters<typeof steeringFor>[0]) {
  const place = await steeringFor(t);
  const { world, module, cycle, admit, provider, ticketOf } = place;
  const repository = world.create("acme/a", 1);
  const issue = world.open(repository, 41, label, strangeLabel);
  module().start();
  await cycle();
  const id = admit(issue);
  return {
    ...place,
    repository,
    issue,
    id,
    unit: ticketOf(issue)!.open!.unit,
    /** Each thing that was written, with its instant. */
    writes: () =>
      provider.calls
        .filter(({ purpose }) => purpose === "effect")
        .map(({ at: instant, request }) => `${instant.slice(11, 19)} ${request}`),
    /** The loop does real I/O. */
    settled: (left = 0) =>
      vi.waitFor(() => expect(ticketOf(issue)!.effects).toHaveLength(left), {
        interval: 1,
        timeout: 5_000,
      }),
  };
}

const issuePath = "/repos/acme/a/issues/41";

test("a comment is found by its marker in the second page, a label goes away by its whole name, and the issue closes", async (t) => {
  const place = await admitted(t);
  const { world, issue, unit, owe, restart, writes, settled, asked, ticketOf, expectSound } = place;
  const marker = "<!-- factory:claim:aaaaaaaaaaaa w1 -->";
  world.comment(issue, null, "Of an account that was deleted", at("09:00:00"));
  world.comment(issue, person, marker, at("09:00:01"));
  world.comment(issue, factory, marker, at("09:00:02"));
  for (let index = 0; index < 120; index += 1)
    world.comment(issue, person, "Hi", at(`09:${10 + Math.floor(index / 10)}:00`));
  owe(issue, claimOf(unit), removal, close);
  asked();
  (await restart()).start();
  await place.clock.advance(0);
  // The three readings of the step went before the sending: what confirms the comment is the next one.
  await settled(1);
  await place.clock.advance(10_000);
  await settled();
  expect(writes()).toEqual([
    `10:00:00 POST ${issuePath}/comments`,
    `10:00:00 DELETE ${issuePath}/labels/${encodeURIComponent(strangeLabel)}`,
    `10:00:00 PATCH ${issuePath}`,
  ]);
  const own = issue.comments.at(-1)!;
  expect(own.author).toBe(factory);
  expect(own.body).toMatch(
    new RegExp(`^<!-- factory:claim:[a-z0-9]{12} w1 ${unit} -->\n\\*\\*Trabalho w1\\*\\*\n`),
  );
  expect(own.body).toContain(ticketOf(issue)!.publications[0]);
  expect(issue).toMatchObject({ labels: [label], isOpen: false });
  expect(
    asked()
      .map(({ purpose }) => purpose)
      .slice(0, 4),
  ).toEqual(["verification", "verification", "verification", "effect"]);
  expectSound();
});

test("one thing is written at a time in a ticket, and what times out is read before anything", async (t) => {
  const place = await admitted(t);
  const { clock, issue, provider, owe, module, writes, settled, asked, expectSound } = place;
  // It reaches GitHub, and the answer does not come in time.
  provider.trouble({ kind: "late", ms: 40_000 }, { module: "steering", bucket: "core", times: 1 });
  owe(issue, removal, close);
  await module().installationChanges.changed();
  await clock.advance(0);
  await vi.waitFor(() => expect(writes()).toHaveLength(1), { timeout: 5_000 });
  await clock.advance(14_000);
  expect(writes()).toHaveLength(1);
  await clock.advance(1_000);
  await settled(1);
  asked();
  await clock.advance(10_000);
  await settled();
  expect(asked().map(({ purpose }) => purpose)).toEqual(["reconciliation"]);
  expect(writes()).toEqual([
    `10:00:00 DELETE ${issuePath}/labels/${encodeURIComponent(strangeLabel)}`,
    `10:00:15 PATCH ${issuePath}`,
  ]);
  expectSound();
});

test("a limit takes no step, and what was owed leaves when it ends", async (t) => {
  const place = await admitted(t);
  const { clock, issue, unit, provider, owe, module, writes, ticketOf, expectSound } = place;
  provider.setQuota("core", { limit: 5000, remaining: 0, resetAt: at("10:20:00") });
  owe(issue, claimOf(unit));
  await module().installationChanges.changed();
  await clock.advance(0);
  await place.cycles(20);
  expect(writes()).toEqual([]);
  expect(ticketOf(issue)!.effects).toMatchObject([{ steps: 0, sending: null }]);
  await clock.advance(5_000);
  // The operation that met the limit writes a file, and may only end now. Awakened before that, it waits one more second.
  await vi.waitFor(
    async () => {
      await module().installationChanges.changed();
      expect(ticketOf(issue)!.effects).toEqual([]);
    },
    { interval: 5, timeout: 5_000 },
  );
  expect(writes()).toEqual([`10:20:05 POST ${issuePath}/comments`]);
  expectSound();
});

test("a repository with another name receives what is due, and one that was archived refuses it", async (t) => {
  const place = await admitted(t);
  const { clock, world, repository, issue, unit, owe, module, writes, settled, ticketOf } = place;
  world.rename(repository, "acme/renamed");
  owe(issue, claimOf(unit));
  await module().installationChanges.changed();
  await clock.advance(0);
  await settled();
  expect(writes()).toEqual(["10:00:00 POST /repos/acme/renamed/issues/41/comments"]);

  repository.isArchived = true;
  owe(issue, close);
  await module().installationChanges.changed();
  await clock.advance(0);
  await vi.waitFor(
    () =>
      expect(ticketOf(issue)!.effects).toMatchObject([
        { refusal: "Repository was archived so is read-only.", nextAt: null },
      ]),
    { timeout: 5_000 },
  );
  await clock.advance(3600_000);
  expect(writes()).toHaveLength(2);
  expect(issue.isOpen).toBe(true);
  place.expectSound();
});

test("what leaves while the repository gets another name does not arrive, and the next attempt goes to the new one", async (t) => {
  const place = await admitted(t);
  const { clock, world, repository, issue, unit, owe, operatingCondition, writes, settled } = place;
  const check = operatingCondition.check.bind(operatingCondition);
  let questions = 0;
  operatingCondition.check = async (request) => {
    // The second one is the last before the sending, after all the readings.
    if (request.act === "notify" && (questions += 1) === 2) world.rename(repository, "acme/new");
    return check(request);
  };
  owe(issue, claimOf(unit));
  await place.module().installationChanges.changed();
  await clock.advance(0);
  await vi.waitFor(() => expect(place.ticketOf(issue)!.effects).toMatchObject([{ steps: 1 }]), {
    timeout: 5_000,
  });
  expect(issue.comments).toEqual([]);
  await clock.advance(10_000);
  await settled();
  expect(writes()).toEqual([
    `10:00:00 POST ${issuePath}/comments`,
    "10:00:10 POST /repos/acme/new/issues/41/comments",
  ]);
  expect(issue.comments).toHaveLength(1);
  place.expectSound();
});

test("a damaged ticket is told, and the others receive what is due", async (t) => {
  const place = await admitted(t);
  const { clock, world, repository, issue, id, owe, module, database, writes } = place;
  const other = world.open(repository, 42, label);
  await place.cycles(1);
  owe(issue, close);
  owe(other, close);
  database.transaction((db) =>
    db.run("UPDATE tickets SET document = substr(document, 2) WHERE id = ?", id),
  );
  await module().installationChanges.changed();
  await clock.advance(0);
  await vi.waitFor(() => expect(other.isOpen).toBe(false), { timeout: 5_000 });
  expect(writes()).toEqual(["10:01:00 PATCH /repos/acme/a/issues/42"]);
  expect(failures(database).map(({ object }) => object)).toContain(`ticket-effects/${id}`);
});

test("what was drawn once is not drawn again, in this ticket or in another", async (t) => {
  const place = await admitted(t);
  const { world, repository, issue, database, clock } = place;
  const other = world.open(repository, 42, label);
  await place.cycles(1);
  const [one, two, three] = ["1", "2", "3"].map((digit) => digit.repeat(12));
  const drawn = [one!, one!, two!, two!, one!, three!];
  const tickets = ticketsIn(database, clock, () => drawn.shift()!);
  const publications = [issue, other].map((ticket, index) => {
    const id = idOf(ticket);
    const intentions = [claimOf("unit"), claimOf("unit")].slice(index);
    tickets.update(id, (current, draw) =>
      owing(current, intentions, { draw, now: at("10:01:00") }),
    );
    return place.ticketOf(ticket)!.publications;
  });
  expect(publications).toEqual([[one, two], [three]]);
});
