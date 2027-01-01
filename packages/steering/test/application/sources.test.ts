import { expect, test } from "vitest";
import { at, idOf, installation, label, minute } from "./installation.ts";

/** One source, `acme/a`, with a ticket that has an open unit, `a`, and one that waits to enter, `free`. At 10:01. */
async function oneSource() {
  const place = installation({ "acme/a": label });
  const { world, create, admit, clock, tracker } = place;
  const repository = world.create("acme/a", 1);
  const a = world.open(repository, 41, label);
  const free = world.open(repository, 42, label);
  const process = create();
  await process.look();
  await clock.advance(minute);
  tracker.asked.length = 0;
  const cycles = async (count: number) => {
    for (let index = 0; index < count; index += 1) {
      await process.look();
      await clock.advance(minute);
    }
  };
  return { ...place, ...process, repository, a, free, idA: admit(a), cycles };
}

test("each source finds the tickets with its own label, whatever the case, and only the ones that ask to enter", async () => {
  const { world, create, kept, clock } = installation({ "acme/a": "go", "acme/b": "Build" });
  const a = world.create("acme/a", 1);
  const b = world.create("acme/b", 2);
  const first = world.open(a, 1, "GO");
  world.open(a, 2, "build");
  const second = world.open(b, 1, "build", "bug");
  world.open(b, 2, "go");
  world.open(a, 3, "go").isOpen = false;
  // It is found, and the reading of the ticket itself says nothing.
  world.open(a, 4, "go").answer = "strange";
  const { look } = create();
  await look();

  expect([...kept.tickets.keys()]).toEqual([idOf(first), idOf(second)]);
  expect(kept.tickets.get(idOf(second))).toEqual({
    source: 2,
    node: second.node,
    number: 1,
    createdAt: second.createdAt,
    page: {
      reference: "acme/b#1",
      title: "Ticket 1",
      url: "https://github.com/acme/b#1",
      editedAt: null,
      foreignPullRequest: null,
    },
    observation: {
      kind: "observed",
      sentAt: at("10:00:00"),
      item: {
        kind: "found",
        isOpen: true,
        isInSource: true,
        hasSubIssues: false,
        labels: ["build", "bug"],
      },
    },
    observations: 1,
    asksToEnter: true,
    evaluation: null,
    open: null,
    cycles: 0,
    delivered: null,
    followed: 0,
    effects: [],
    notices: { last: 0, open: [], closed: [] },
    publications: [],
    hadToClose: false,
    commentsReadTo: null,
    commands: [],
  });

  // Without the label it is not observed any more, and with it again it is the same ticket.
  first.labels = [];
  await clock.advance(minute);
  await look();
  expect(kept.tickets.get(idOf(first))).toMatchObject({ asksToEnter: false, observations: 2 });
  first.labels = ["go"];
  await clock.advance(minute);
  await look();
  expect(kept.tickets.get(idOf(first))).toMatchObject({ asksToEnter: true, observations: 3 });
});

test("an issue that loses the label between the two readings of the cycle does not become a ticket", async () => {
  const { world, create, kept, tracker } = installation({ "acme/a": label });
  const issue = world.open(world.create("acme/a", 1), 41, label);
  tracker.wait = async () => void (issue.labels = []);
  await create().look();
  expect(tracker.asked.map(({ what }) => what)).toEqual(["acme/a", "1 tickets"]);
  expect(kept.tickets.size).toBe(0);
});

test("a repository with another name is the same source, and another one with the old name is another source", async () => {
  const { world, repository, a, idA, cycles, kept, apply, authorization, ticketOf } =
    await oneSource();
  world.rename(repository, "acme/renamed");
  const other = world.create("acme/a", 9);
  const stranger = world.open(other, 41, label);
  await cycles(1);

  expect(kept.sources).toMatchObject([
    { name: "a-issues", found: { number: 1, name: "acme/renamed" } },
  ]);
  expect(ticketOf(a)?.page.reference).toBe("acme/renamed#41");
  expect(kept.tickets.has(idOf(stranger))).toBe(false);

  // Another version of the Definition has the names read again.
  apply("2", { "acme/a": label });
  await cycles(1);
  expect(kept.sources).toMatchObject([
    { name: "a-issues", found: { number: 9 }, isToFind: false },
    { name: null, found: { number: 1 }, isToFind: false },
  ]);
  expect(kept.tickets.has(idOf(stranger))).toBe(true);
  expect(authorization(idA).state).toBe("authorized");
  a.labels = [];
  await cycles(1);
  expect(authorization(idA).state).toBe("withdrawn");

  // The team corrects the name: it is one source again.
  apply("3", { "acme/renamed": label });
  await cycles(2);
  expect(kept.sources).toMatchObject([{ name: "renamed-issues", found: { number: 1 } }]);
});

test("with another label in the Definition, only who has not entered needs the new one", async () => {
  const { a, free, idA, cycles, kept, apply, authorization, world, repository } = await oneSource();
  const late = world.open(repository, 43, "new");
  apply("2", { "acme/A": "new" });
  await cycles(1);
  expect(authorization(idA)).toEqual({ state: "authorized", fact: null });
  expect(kept.tickets.get(idOf(free))?.asksToEnter).toBe(false);
  expect(kept.tickets.get(idOf(late))?.asksToEnter).toBe(true);
  expect(kept.cycle.definition).toBe(`acme/factory-definition@${"2".repeat(40)}`);
  a.labels = ["new"];
  await cycles(1);
  expect(authorization(idA).fact?.text).toBe("a label `ready-for-agent` foi retirada");
});

test("a source that leaves the Definition is read while it has an open unit, and finds nobody", async () => {
  const place = await oneSource();
  const { world, repository, a, free, idA, cycles, kept, apply, authorization } = place;
  world.create("acme/b", 2);
  free.answer = "lost";
  await cycles(1);
  expect(Object.keys(kept.cycle.unread)).toEqual([idOf(free)]);
  apply("2", { "acme/b": label });
  const late = world.open(repository, 43, label);
  await cycles(1);
  expect(kept.sources.map(({ name, found }) => [name, found?.number])).toEqual([
    ["b-issues", 2],
    [null, 1],
  ]);
  expect(kept.tickets.has(idOf(late))).toBe(false);
  expect(kept.tickets.get(idOf(free))?.asksToEnter).toBe(false);
  expect(kept.cycle.unread).toEqual({});
  expect(authorization(idA).state).toBe("authorized");

  // Nobody looks for a ticket there, and what does not change is not recorded.
  Object.assign(place.writes, { ofTickets: 0, ofSources: 0 });
  place.tracker.asked.length = 0;
  await cycles(2);
  expect(place.tracker.asked.map(({ what }) => what)).toEqual(["acme/b,acme/a", "acme/b,acme/a"]);
  expect(place.writes).toMatchObject({ ofTickets: 0, ofSources: 0 });
  a.isOpen = false;
  await cycles(1);
  expect(authorization(idA).fact?.code).toBe("ticket-closed");

  // The unit ends.
  kept.tickets.set(idA, { ...kept.tickets.get(idA)!, open: null });
  await cycles(1);
  expect(kept.sources).toHaveLength(1);
});

test("without a Definition that can be read, the open units are still observed, and nobody else is found", async () => {
  const { definitionContent, apply, world, repository, a, idA, cycles, kept, authorization } =
    await oneSource();
  const late = world.open(repository, 43, label);
  a.subIssues = 1;
  definitionContent.damage(apply("2", { "acme/a": label }));
  await cycles(1);
  expect(authorization(idA).fact?.code).toBe("has-sub-issues");
  expect(kept.tickets.has(idOf(late))).toBe(false);
  expect(kept.cycle.definition).toBe(`acme/factory-definition@${"1".repeat(40)}`);

  definitionContent.read = async () => ({ kind: "unreadable" });
  definitionContent.applied = async () => ({
    kind: "applied",
    version: `acme/factory-definition@${"3".repeat(40)}`,
  });
  await cycles(1);
  expect(kept.tickets.has(idOf(late))).toBe(false);
  expect(kept.sources).toHaveLength(1);
});

test("a new Installation, without a Definition, asks GitHub for nothing", async () => {
  const { definitionContent, create, tracker, kept } = installation({ "acme/a": label });
  definitionContent.applied = async () => ({ kind: "nothing-applied" });
  await create().look();
  expect(tracker.asked).toEqual([]);
  expect(tracker.cycles).toMatchObject([{ hourlyCeiling: 60 }]);
  expect(kept.cycle.trouble).toBeNull();
});

test("a repository that nobody finds does not stop the others, and is looked for by the name until it comes", async () => {
  const { world, create, kept, clock } = installation({ "acme/a": label, "acme/typo": label });
  const issue = world.open(world.create("acme/a", 1), 41, label);
  const { look } = create();
  await look();
  expect(kept.tickets.has(idOf(issue))).toBe(true);
  expect(kept.sources[1]).toMatchObject({ found: null, isToFind: true, trouble: { failures: 1 } });

  const late = world.open(world.create("acme/typo", 2), 1, label);
  await clock.advance(minute);
  await look();
  expect(kept.tickets.has(idOf(late))).toBe(true);
  expect(kept.sources[1]).toMatchObject({ found: { number: 2 }, isToFind: false, trouble: null });
});

test("a damaged ticket stops neither the reading nor the other tickets, and is not created again", async () => {
  const { a, free, idA, cycles, kept, follow, authorization, writes } = await oneSource();
  kept.tickets.set(idA, { ...kept.tickets.get(idA)!, followed: 0 });
  kept.damaged.add(idA);
  a.labels = [label, "bug"];
  free.title = "Another title";
  writes.ofTickets = 0;
  await cycles(2);
  expect(kept.tickets.get(idOf(free))?.page.title).toBe("Another title");
  expect(writes.ofTickets).toBe(1);
  await expect(follow()).rejects.toThrow("cannot be read");
  expect(() => authorization(idA)).toThrow("no open unit can be read");
  expect(() => authorization(idOf(free))).toThrow("no open unit can be read");
  expect(() => authorization("github:1:0")).toThrow("no open unit can be read");
});
