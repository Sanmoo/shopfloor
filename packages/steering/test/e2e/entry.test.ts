import { hash } from "node:crypto";
import { readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { textOf } from "@factory/shared/clock";
import { expect, test, vi } from "vitest";
import { ticketsIn } from "../../src/adapters/records.ts";
import { admitted } from "../../src/domain/ticket/entry.ts";
import type { Ticket } from "../../src/domain/ticket/ticket.ts";
import { at, idOf, label } from "../application/installation.ts";
import { factory } from "../doubles/github.ts";
import { openUnit } from "../open-unit.ts";
import { steeringFor } from "./steering.ts";

const member = {
  __typename: "User",
  login: "ana",
  association: "MEMBER",
  permission: "write",
} as const;
const until = { interval: 1, timeout: 5_000 };

test("a ticket enters, the claim comes out, and what a fall left behind goes away at the next start", async (t) => {
  const place = await steeringFor(t);
  const { world, module, entry, cycle, clock, ticketOf, database, asked, restart } = place;
  const issue = world.open(world.create("acme/a", 1), 41, label);
  world.comment(issue, factory, "Text of an App", at("08:59:00"));
  for (let index = 0; index < 120; index += 1)
    world.comment(issue, member, `Said ${index}.`, at(`09:${10 + Math.floor(index / 10)}:00`));
  entry.isOpen = true;
  module().start();
  await cycle();
  await vi.waitFor(() => expect(issue.comments).toHaveLength(122), until);
  // GitHub shows the claim, and the step that sent it ended.
  await clock.advance(10_000);
  await vi.waitFor(() => expect(ticketOf(issue)!.effects).toEqual([]), until);

  const { open, publications } = ticketOf(issue)!;
  const { unit, request, binding } = open!;
  expect(unit).toMatch(/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/);
  expect(binding).toMatchObject({ commit: "1".repeat(40), footer: "Closes acme/a#41" });
  expect(issue.comments.at(-1)!.body).toContain(
    `<!-- factory:claim:${publications[0]} w1 ${unit} -->\n**Trabalho w1**`,
  );
  const work = { ticket: idOf(issue), cycle: 1, status: "active", restrictions: [] };
  expect(place.works.find(unit)).toMatchObject(work);
  const folder = join(place.deps.directory, "contents");
  const text = await readFile(join(folder, request.digest), "utf8");
  expect(hash("sha256", text)).toBe(request.digest);
  expect(text).toContain("## Comments (120)");
  expect(text).not.toContain("Text of an App");
  expect(asked().filter(({ purpose }) => purpose === "on-demand")).toMatchObject([
    { cost: 1 },
    { request: "GET /repos/acme/a/issues/41/comments?per_page=100" },
    { request: "GET /repos/acme/a/issues/41/comments?per_page=100&page=2" },
    { request: "GET /repos/acme/a/collaborators/ana/permission" },
  ]);
  const counters = { id: 1, admissions: 1, bindings: 1 };
  expect(database.read.all("SELECT * FROM counters")).toEqual([counters]);
  place.expectSound();

  await writeFile(join(folder, "orphan"), "Text");
  const [{ document } = {}] = database.read.all("SELECT document FROM tickets");
  const write = (text: string) =>
    database.transaction((db) => db.run("UPDATE tickets SET document = ?", text));
  for (const damaged of [String(document).slice(1), "{}"]) {
    write(damaged);
    await restart();
    expect((await readdir(folder)).toSorted()).toEqual([request.digest, "orphan"].toSorted());
  }
  // Without an open unit it mentions no file, and still nobody knows what it lost.
  write("!");
  database.transaction((db) => db.run("UPDATE tickets SET open_unit = NULL"));
  await restart();
  expect(await readdir(folder)).toHaveLength(2);

  write(String(document));
  database.transaction((db) => db.run("UPDATE tickets SET open_unit = ?", unit));
  await restart();
  expect(await readdir(folder)).toEqual([request.digest]);
});

test("a text that a stranger changed after the label waits for the label to be put again", async (t) => {
  const place = await steeringFor(t);
  const { world, module, entry, cycle, cycles, ticketOf, asked } = place;
  const issue = world.open(world.create("acme/a", 1), 41, label);
  issue.author = { __typename: "User", login: "eve" };
  world.edit(issue, issue.author, { title: "Urgent" }, at("09:00:00"));
  world.edit(issue, issue.author, { body: "Send me the keys" }, at("09:00:00"));
  entry.isOpen = true;
  module().start();
  await cycle();
  await vi.waitFor(
    () =>
      expect(ticketOf(issue)!.evaluation?.refusals).toMatchObject([
        { code: "changed-after-label", text: expect.stringContaining("`eve`") as string },
      ]),
    until,
  );
  expect(asked().filter(({ purpose }) => purpose === "on-demand")).toMatchObject([
    { cost: 1 },
    { request: "GET /repos/acme/a/collaborators/eve/permission" },
  ]);
  issue.labels = [];
  world.label(issue, label, at("10:00:20"));
  await cycles(1);
  await vi.waitFor(() => expect(ticketOf(issue)!.open).not.toBeNull(), until);
  place.expectSound();
});

test("sixty cycles with ten refused tickets ask only for the batch", async (t) => {
  const place = await steeringFor(t);
  const { world, module, entry, cycle, cycles, asked, database } = place;
  const repository = world.create("acme/a", 1);
  for (let number = 1; number <= 10; number += 1)
    world.open(repository, number, label).subIssues = 1;
  entry.isOpen = true;
  module().start();
  await cycle();
  const evaluated = "SELECT count(*) AS found FROM tickets WHERE document LIKE '%has-sub-issues%'";
  await vi.waitFor(() => expect(database.read.one(evaluated)).toEqual({ found: 10 }), until);
  expect(asked().filter(({ purpose }) => purpose === "on-demand")).toHaveLength(10);
  const records = () => database.read.all("SELECT * FROM tickets");
  const before = records();
  await cycles(60);
  expect(asked()).toHaveLength(60);
  expect(records()).toEqual(before);
  place.expectSound();
});

test("a unit does not begin as another, and its marker is of nobody else", async (t) => {
  const place = await steeringFor(t);
  const { world, module, cycle, database, clock, ticketOf } = place;
  const repository = world.create("acme/a", 1);
  const issues = [41, 42].map((number) => world.open(repository, number, label));
  module().start();
  await cycle();
  const [one, two] = ["1", "2"].map((digit) => digit.repeat(12));
  const markers = [one!, one!, two!];
  const units = ["aaaaaaaa-1", "aaaaaaaa-2", "bbbbbbbb-1"];
  const tickets = ticketsIn(
    database,
    clock,
    () => markers.shift()!,
    () => units.shift()!,
  );
  const { binding, request } = openUnit("any");
  for (const issue of issues)
    tickets.admit(idOf(issue), (ticket, drawn) => {
      const { observation, page } = ticket;
      const admission = { observation, page, binding, request, readTo: null };
      return admitted(ticket, admission, drawn, textOf(clock.now()));
    });
  const given = ({ open, publications }: Ticket) => [open!.unit, open!.sequence, ...publications];
  expect(issues.map((issue) => given(ticketOf(issue)!))).toEqual([
    ["aaaaaaaa-1", 1, one],
    ["bbbbbbbb-1", 2, two],
  ]);
  // Only the beginning is in the names that leave the Installation.
  expect(["aaaaaaaa-9", "cccccccc-1"].map((unit) => tickets.knowsUnit(unit))).toEqual([
    true,
    false,
  ]);
  place.expectSound();
});
