import { failures } from "@factory/shared/work-loop";
import { expect, test } from "vitest";
import { factory, type Issue } from "../doubles/github.ts";
import { at, idOf, label } from "../application/installation.ts";
import { steeringFor } from "./steering.ts";

test("250 tickets are found in three pages, with the label in another case, and then observed by their identity", async (t) => {
  const { world, module, cycle, cycles, asked, database, expectSound } = await steeringFor(t);
  const repository = world.create("acme/a", 1);
  for (let number = 1; number <= 250; number += 1)
    world.open(repository, number, label.toUpperCase());
  module().start();
  await cycle();
  expect(asked()).toHaveLength(6);
  expect(database.read.one("SELECT count(*) AS found FROM tickets")).toEqual({ found: 250 });
  await cycles(1);
  expect(asked()).toHaveLength(5);
  expect(database.read.one("SELECT count(*) AS found FROM tickets WHERE observation = 1")).toEqual({
    found: 250,
  });
  expectSound();
});

test("a part of the tickets that does not come is not hidden by a ticket that was discovered", async (t) => {
  const { world, provider, module, cycle, cycles, admit, database, expectSound } =
    await steeringFor(t);
  const repository = world.create("acme/a", 1);
  const issues = Array.from({ length: 101 }, (_, index) =>
    world.open(repository, index + 1, label),
  );
  module().start();
  await cycle();
  // The first request is the one of the ticket that does not fit in the other.
  const id = admit(issues.at(-1)!);
  const late = world.open(repository, 200, label);
  provider.trouble({ kind: "server-error", status: 502 }, { module: "steering", times: 1 });
  await cycles(1);
  expect(database.read.one("SELECT id FROM tickets WHERE id = ?", idOf(late))).toBeDefined();
  expect(module().authorization(id).fact?.code).toBe("batch-failed");
  expectSound();
});

const human = { __typename: "User", login: "factory" };
test.for<[string, (issue: Issue) => void, page: object, item: object]>([
  ["sub-issues", (issue) => (issue.subIssues = 1), {}, { hasSubIssues: true }],
  ["another title", (issue) => (issue.title = "New"), { title: "New" }, {}],
  ["another text", (issue) => (issue.editedAt = at("10:00:30")), { editedAt: at("10:00:30") }, {}],
  [
    "a pull request of a person with the name of the App",
    (issue) => issue.pullRequests.push({ state: "OPEN", author: human }),
    { foreignPullRequest: { url: "https://github.com/acme/a/pull/57", isMerged: false } },
    {},
  ],
  [
    "a merged pull request of an account that was deleted",
    (issue) => issue.pullRequests.push({ state: "MERGED", author: null }),
    { foreignPullRequest: { url: "https://github.com/acme/a/pull/57", isMerged: true } },
    {},
  ],
  [
    "a pull request of the Factory, and one that was closed",
    (issue) =>
      issue.pullRequests.push(
        { state: "OPEN", author: factory },
        { state: "CLOSED", author: human },
      ),
    { foreignPullRequest: null },
    {},
  ],
  ["another label", (issue) => issue.labels.push("bug"), {}, { labels: [label, "bug"] }],
  ["the issue closed", (issue) => (issue.isOpen = false), {}, { isOpen: false }],
  [
    "the repository with another name",
    ({ repository }) => (repository.name = "acme/Renamed"),
    { reference: "acme/Renamed#41", url: "https://github.com/acme/Renamed/issues/41" },
    { isInSource: true },
  ],
])("what a reading sees: %s", async ([, change, page, item], t) => {
  const { world, module, cycle, cycles, ticketOf, expectSound } = await steeringFor(t);
  const issue = world.open(world.create("acme/a", 1), 41, label);
  module().start();
  await cycle();
  const before = ticketOf(issue)!;
  change(issue);
  await cycles(1);
  const after = ticketOf(issue)!;
  expect(after.page).toEqual({ ...before.page, ...page });
  expect(after.observation.item).toEqual({ ...before.observation.item, ...item });
  expectSound();
});

test("what is about one ticket, one source or a failure of GitHub withdraws nobody else", async (t) => {
  const place = await steeringFor(t, { "acme/a": label, "acme/b": label });
  const {
    world,
    provider,
    module,
    cycle,
    cycles,
    admit,
    causeOf,
    database,
    recorded,
    expectSound,
  } = place;
  const a = world.create("acme/a", 1);
  const b = world.create("acme/b", 2);
  const issues = [1, 2, 3, 4, 5].map((number) => world.open(a, number, label));
  const [transferred, deleted, lost, strange] = issues;
  const other = world.open(b, 6, label);
  module().start();
  await cycle();
  const ids = [...issues, other].map(admit);
  // With nothing going on, the Work of a ticket that does not authorize it ends at once.
  const states = () =>
    ids.map((id) => causeOf(id) ?? module().authorization(id).fact?.code ?? "authorized");

  Object.assign(transferred!, { fate: "transferred" });
  Object.assign(deleted!, { fate: "deleted" });
  Object.assign(lost!, { answer: "lost" });
  Object.assign(strange!, { answer: "strange" });
  await cycles(1);
  const gone = ["out-of-source", "out-of-source"];
  expect(states()).toEqual([...gone, "item-unread", "item-unread", "authorized", "authorized"]);

  b.isVisible = false;
  await cycles(1);
  expect(states()).toEqual([...gone, "item-unread", "item-unread", "authorized", "batch-failed"]);
  b.isVisible = true;
  await cycles(1);
  expect(states().slice(-2)).toEqual(["authorized", "authorized"]);

  const ofTickets = () => database.read.all("SELECT * FROM tickets");
  const before = ofTickets();
  provider.trouble({ kind: "server-error", status: 502 }, { module: "steering", times: 1 });
  provider.trouble({ kind: "dropped" }, { module: "steering", times: 2 });
  await cycles(1);
  const allFailed = ["batch-failed", "batch-failed", "batch-failed", "batch-failed"];
  expect(states()).toEqual([...gone, ...allFailed]);
  await cycles(1);
  expect(states()).toEqual([...gone, ...allFailed]);
  expect(ofTickets()).toEqual(before);

  // Each unit was followed once, by the loop.
  await recorded(() =>
    expect(database.read.one("SELECT sum(owes) AS owing FROM tickets")).toEqual({ owing: 0 }),
  );
  expectSound();
});

test("an answer that takes too long is not recorded, not even when it comes", async (t) => {
  const place = await steeringFor(t);
  const { world, provider, module, cycle, clock, cycles, admit, ticketOf, database, expectSound } =
    place;
  const issue = world.open(world.create("acme/a", 1), 41, label);
  module().start();
  await cycle();
  const id = admit(issue);
  issue.labels = [];
  // GitHub reads the ticket without the label, and somebody puts it back before the answer comes.
  provider.trouble({ kind: "late", ms: 40_000 }, { module: "steering", times: 1 });
  await clock.advance(60_000);
  issue.labels = [label];
  await clock.advance(15_000);
  await place.recorded(() =>
    expect(database.read.one("SELECT ended_at FROM cycle")).toEqual({ ended_at: at("10:01:15") }),
  );
  expect(module().authorization(id).fact?.code).toBe("batch-failed");
  await clock.advance(45_000);
  await cycle();
  await cycles(1);
  expect(module().authorization(id)).toEqual({ state: "authorized", fact: null });
  expect(ticketOf(issue)?.observations).toBe(1);
  expectSound();
});

test("a repository that gets another name while its tickets are read alone withdraws nobody", async (t) => {
  const { world, provider, module, cycle, clock, admit, database, recorded, expectSound } =
    await steeringFor(t);
  const repository = world.create("acme/a", 1);
  const issue = world.open(repository, 41, label);
  module().start();
  await cycle();
  const id = admit(issue);
  // Its tickets come null, and the name changes before the answer comes.
  repository.hasIssues = false;
  provider.trouble({ kind: "late", ms: 5_000 }, { module: "steering", times: 1 });
  await clock.advance(60_000);
  world.rename(repository, "acme/renamed");
  await clock.advance(5_000);
  await recorded(() =>
    expect(database.read.one("SELECT ended_at FROM cycle")).toEqual({ ended_at: at("10:01:05") }),
  );
  expect(module().authorization(id).fact?.code).toBe("item-unread");

  repository.hasIssues = true;
  await clock.advance(55_000);
  await cycle();
  expect(module().authorization(id)).toEqual({ state: "authorized", fact: null });
  expectSound();
});

test("a shorter cadence holds as soon as it is applied, and the sleep of the machine does not delay a longer one", async (t) => {
  const { world, module, cycle, clock, asked, pollingCadence, expectSound } = await steeringFor(t);
  world.create("acme/a", 1);
  pollingCadence.values = { seconds: 900 };
  module().start();
  await cycle();
  asked();
  for (let minutes = 1; minutes <= 5; minutes += 1) await clock.advance(60_000);
  expect(asked()).toEqual([]);
  pollingCadence.values = { seconds: 60 };
  await module().installationChanges.changed();
  await cycle();
  expect(asked()).toHaveLength(1);

  pollingCadence.values = { seconds: 900 };
  await clock.advance(60_000);
  expect(asked()).toEqual([]);
  clock.set(at("10:30:00"));
  await clock.advance(60_000);
  await cycle();
  expect(asked()).toHaveLength(1);
  expectSound();
});

test("a limit of GitHub closes nothing: the next reading comes when it ends", async (t) => {
  const {
    world,
    provider,
    module,
    cycle,
    clock,
    cycles,
    admit,
    causeOf,
    asked,
    ticketOf,
    expectSound,
  } = await steeringFor(t);
  const issue = world.open(world.create("acme/a", 1), 41, label);
  module().start();
  await cycle();
  const id = admit(issue);
  provider.setQuota("graphql", { limit: 5000, remaining: 0, resetAt: at("10:20:00") });
  issue.labels = [];
  await cycles(1);
  expect(module().authorization(id).fact).toEqual({
    code: "rate-limited",
    text: "o GitHub limitou as chamadas até 2026-12-26 10:20 UTC",
  });
  expect(ticketOf(issue)?.observations).toBe(1);
  asked();
  await clock.advance(18 * 60_000);
  expect(asked()).toEqual([]);
  await cycles(1);
  expect(asked()).toHaveLength(1);
  expect(causeOf(id)).toBe("label-removed");
  expectSound();
});

test("with less than 20% of the quota, nobody looks for tickets until it is back", async (t) => {
  const { world, provider, module, cycle, cycles, asked, database, expectSound } =
    await steeringFor(t);
  const repository = world.create("acme/a", 1);
  provider.setQuota("graphql", { limit: 5000, remaining: 1000, resetAt: at("10:03:00") });
  module().start();
  await cycle();
  const issue = world.open(repository, 41, label);
  const found = () => database.read.all("SELECT id FROM tickets").map(({ id }) => id);
  await cycles(2);
  // Without any ticket, it still asks how much is left.
  expect(asked().map(({ cost }) => cost)).toEqual([1, 1, 1]);
  expect(found()).toEqual([]);
  await cycles(2);
  expect(found()).toEqual([idOf(issue)]);
  expectSound();
});

test("a damaged ticket stops neither the reading nor the others, and a change of the Installation wakes the loop", async (t) => {
  const place = await steeringFor(t);
  const { world, module, cycle, cycles, admit, ticketOf, database, operatingCondition } = place;
  const repository = world.create("acme/a", 1);
  const [damaged, sound] = [41, 42].map((number) => world.open(repository, number, label));
  operatingCondition.isStopping = true;
  module().start();
  await place.clock.advance(0);
  expect(place.asked()).toEqual([]);
  operatingCondition.isStopping = false;
  await module().installationChanges.changed();
  await cycle();

  const id = admit(damaged!);
  const row = () => database.read.one("SELECT * FROM tickets WHERE id = ?", id);
  database.transaction((db) =>
    db.run("UPDATE tickets SET document = substr(document, 2) WHERE id = ?", id),
  );
  const before = row();
  damaged!.title = "Nobody records it";
  sound!.title = "Another title";
  await cycles(1);
  expect(ticketOf(sound!)?.page.title).toBe("Another title");
  expect(row()).toEqual(before);
  // To follow it is what breaks, and to make its Work begin, and only that.
  const broken = failures(database).map(({ object }) => object);
  expect(broken).toEqual([`ticket/${id}`, `ticket-debts/${id}`]);
});

test("the ticket of a source that left goes on being read after its record was damaged for a while", async (t) => {
  const place = await steeringFor(t);
  const { world, module, cycle, cycles, admit, causeOf, apply, database, expectSound } = place;
  const issue = world.open(world.create("acme/a", 1), 41, label);
  world.create("acme/b", 2);
  module().start();
  await cycle();
  const id = admit(issue);
  apply("2", { "acme/b": label });
  await cycles(1);
  const { document } = database.read.one("SELECT document FROM tickets WHERE id = ?", id)!;
  const write = (text: string) =>
    database.transaction((db) => db.run("UPDATE tickets SET document = ? WHERE id = ?", text, id));
  write(String(document).slice(1));
  await cycles(1);
  write(String(document));
  await cycles(1);
  expect(module().authorization(id)).toEqual({ state: "authorized", fact: null });
  issue.labels = [];
  await cycles(1);
  expect(causeOf(id)).toBe("label-removed");
  expectSound();
});

test("what is known of the sources survives a restart, also of one that nobody found and of one that left", async (t) => {
  const place = await steeringFor(t, { "acme/a": label, "acme/typo": label });
  const { world, module, cycle, cycles, admit, causeOf, apply, restart, database, expectSound } =
    place;
  const issue = world.open(world.create("Acme/A", 1), 41, label);
  world.create("acme/b", 2);
  module().start();
  await cycle();
  const id = admit(issue);
  apply("2", { "acme/b": label });
  await cycles(1);
  (await restart()).start();
  // The label of the source counts no more, and the one of the binding does.
  issue.labels = [];
  await cycles(1);
  expect(causeOf(id)).toBe("label-removed");
  const { document, ...columns } = database.read.one("SELECT * FROM tickets")!;
  expect(JSON.parse(String(document))).toMatchObject({ page: { reference: "Acme/A#41" } });
  expect(columns).toEqual({
    id,
    source: 1,
    reference: "acme/a#41",
    open_unit: null,
    cycle: null,
    definition: null,
    is_observed: 0,
    observation: 3,
    owes: 0,
    is_carrying: 0,
    next_effect: null,
  });
  expect(database.read.all("SELECT name, number, trouble FROM sources")).toEqual([
    { name: "b-issues", number: 2, trouble: "null" },
    { name: null, number: 1, trouble: "null" },
  ]);
  expectSound();
});
