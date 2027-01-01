import { expect, test } from "vitest";
import type { Issue } from "../doubles/github.ts";
import { at, idOf, installation, label, minute } from "./installation.ts";

const authorized = { state: "authorized", fact: null };
const inconclusive = (code: string, text: string) => ({
  state: "inconclusive",
  fact: { code, text },
});
const unread = inconclusive("item-unread", "o GitHub não respondeu sobre este Ticket");
const failed = { kind: "failed", notBefore: null } as const;

/** At 10:00, after one cycle: two sources, with one admitted ticket in each. */
async function twoSources() {
  const place = installation({ "acme/a": label, "acme/b": label }, "09:59:00");
  const { world, create, admit, clock, tracker } = place;
  const a = world.open(world.create("acme/a", 1), 41, label);
  const b = world.open(world.create("acme/b", 2), 42, label);
  const process = create();
  await process.look();
  await clock.advance(minute);
  tracker.asked.length = 0;
  return { ...place, ...process, a, b, idA: admit(a), idB: admit(b) };
}

test("the reading brings 30 of 34 tickets: nobody knows of the other 4, and nothing is recorded in them", async () => {
  const { world, create, admit, clock, writes, kept } = installation({ "acme/a": label });
  const repository = world.create("acme/a", 1);
  const issues = Array.from({ length: 34 }, (_, index) => world.open(repository, index + 1, label));
  const { look, authorization } = create();
  await look();
  const ids = issues.map((issue) => admit(issue));
  for (const issue of issues.slice(0, 2)) issue.answer = "lost";
  for (const issue of issues.slice(2, 4)) issue.answer = "strange";
  const before = new Map(kept.tickets);
  writes.ofTickets = 0;

  await clock.advance(minute);
  await look();

  expect(ids.map(authorization)).toEqual([...Array(4).fill(unread), ...Array(30).fill(authorized)]);
  expect(kept.tickets).toEqual(before);
  expect(writes.ofTickets).toBe(0);

  for (const issue of issues) issue.answer = "whole";
  await clock.advance(minute);
  await look();
  expect(ids.map(authorization)).toEqual(Array(34).fill(authorized));
  expect(kept.cycle.unread).toEqual({});
});

test("when everything fails, the tries follow the series, the second one with a request for each source", async () => {
  const { clock, tracker, look, next, authorization, idA, b, ticketOf, kept } = await twoSources();
  tracker.refuse = () => failed;
  b.labels = [];
  const kepts = [ticketOf(b), kept.sources];

  for (const time of ["10:01", "10:03", "10:07", "10:15", "10:30"]) {
    await look();
    expect(next()).toBe(at(`${time}:00`));
    expect(authorization(idA)).toEqual(
      inconclusive(
        "batch-failed",
        `a última leitura do GitHub falhou; nova tentativa em 2026-12-26 ${time} UTC`,
      ),
    );
    clock.set(at(`${time}:00`));
  }
  // What did not come never becomes something that happened to the ticket or to the source.
  expect([ticketOf(b), kept.sources]).toEqual(kepts);

  tracker.refuse = () => null;
  await look();
  expect(tracker.asked.map(({ at: instant, what }) => `${instant.slice(11, 16)} ${what}`)).toEqual([
    "10:00 acme/a,acme/b",
    "10:01 acme/a",
    "10:01 acme/b",
    "10:03 acme/a,acme/b",
    "10:07 acme/a,acme/b",
    "10:15 acme/a,acme/b",
    "10:30 acme/a,acme/b",
  ]);
  expect(authorization(idA)).toEqual(authorized);
  expect(ticketOf(b)?.open?.withdrawal?.code).toBe("label-removed");

  // The next failure starts the series again.
  expect(next()).toBe(at("10:31:00"));
  await clock.advance(minute);
  tracker.refuse = () => failed;
  await look();
  expect(next()).toBe(at("10:32:00"));
});

test("a source that breaks the reading goes on alone, with the count it had, and the others go on together", async () => {
  const { clock, tracker, look, next, authorization, idA, idB } = await twoSources();
  tracker.refuse = (repositories) => (repositories.includes("acme/b") ? failed : null);

  await look();
  await clock.advance(minute);
  await look();
  expect(authorization(idA)).toEqual(authorized);
  expect(authorization(idB)).toEqual(
    inconclusive(
      "batch-failed",
      "a última leitura do GitHub falhou; nova tentativa em 2026-12-26 10:03 UTC",
    ),
  );
  for (let minutes = 2; minutes <= 16; minutes += 1) {
    await clock.advance(minute);
    expect(next()).toBeUndefined();
    await look();
  }
  const asked = tracker.asked
    .filter(({ what }) => what !== "acme/a")
    .map(({ at: instant, what }) => `${instant.slice(11, 16)} ${what}`);
  expect(asked).toEqual([
    "10:00 acme/a,acme/b",
    "10:01 acme/b",
    "10:03 acme/b",
    "10:07 acme/b",
    "10:15 acme/b",
  ]);
  // The first one failed together.
  expect(tracker.asked.filter(({ what }) => what === "acme/a")).toHaveLength(16);

  tracker.refuse = () => null;
  clock.set(at("10:30:00"));
  await look();
  await clock.advance(minute);
  await look();
  expect(authorization(idB)).toEqual(authorized);
  expect(tracker.asked.at(-1)?.what).toBe("acme/a,acme/b");
});

test("with a long cadence, the source that goes on alone is tried again when the text says", async () => {
  const { clock, tracker, look, authorization, idB, pollingCadence } = await twoSources();
  pollingCadence.values = { seconds: 900 };
  tracker.refuse = (repositories) => (repositories.includes("acme/b") ? failed : null);
  for (const [time, next] of [
    ["10:14", "10:29"],
    ["10:29", "10:44"],
    ["10:44", "10:59"],
  ]) {
    clock.set(at(`${time}:00`));
    await look();
    expect(tracker.asked.filter(({ what }) => what !== "acme/a").at(-1)?.at).toBe(at(`${time}:00`));
    expect(authorization(idB).fact?.text).toBe(
      `a última leitura do GitHub falhou; nova tentativa em 2026-12-26 ${next} UTC`,
    );
  }
});

test("when the tickets just discovered do not come, the reading failed, and what came is recorded", async () => {
  const { a, idA, look, tracker, authorization, ticketOf, world } = await twoSources();
  a.title = "Another title";
  world.open(a.repository, 50, label);
  // The second request of the cycle, without any source.
  tracker.refuse = (repositories) => (repositories.length === 0 ? failed : null);
  await look();
  expect(authorization(idA).fact?.code).toBe("batch-failed");
  expect(ticketOf(a)?.page.title).toBe("Another title");
});

test("a source that comes null is in trouble alone: nobody asks for each one of its 40 tickets", async () => {
  const { world, create, admit, clock, tracker, kept } = installation({
    "acme/a": label,
    "acme/b": label,
  });
  const lost = world.create("acme/a", 1);
  const issues = Array.from({ length: 40 }, (_, index) => world.open(lost, index + 1, label));
  const other = world.open(world.create("acme/b", 2), 41, label);
  const { look, authorization } = create();
  await look();
  const ids = issues.map((issue) => admit(issue));
  const idOther = admit(other);
  const before = new Map(kept.tickets);
  tracker.asked.length = 0;

  lost.isVisible = false;
  for (let minutes = 1; minutes <= 4; minutes += 1) {
    await clock.advance(minute);
    await look();
  }
  expect(tracker.asked.map(({ at: instant, what }) => `${instant.slice(11, 16)} ${what}`)).toEqual([
    "10:01 acme/a,acme/b",
    "10:02 acme/b",
    "10:02 acme/a",
    "10:03 acme/b",
    "10:04 acme/b",
    "10:04 acme/a",
  ]);
  expect(ids.map((id) => authorization(id).state)).toEqual(Array(40).fill("inconclusive"));
  expect(authorization(idOther)).toEqual(authorized);
  expect(kept.tickets).toEqual(before);
});

test("a restart in the middle of a cycle, and two more in the same minute, make one cycle only", async () => {
  const { tracker, create, world, clock } = installation({ "acme/a": label });
  world.create("acme/a", 1);
  tracker.wait = () => Promise.reject(new Error("the process fell"));
  await expect(create().look()).rejects.toThrow("the process fell");
  tracker.wait = async () => {};

  for (const _ of ["once", "twice", "again"]) {
    await clock.advance(10_000);
    const { look, next } = create();
    expect(next()).toBe(at("10:01:00"));
    await look();
  }
  expect(tracker.asked).toHaveLength(1);
  await clock.advance(30_000);
  await create().look();
  expect(tracker.asked).toHaveLength(2);
});

test("60 equal cycles only record the cycle, also when the labels come in another order", async () => {
  const { a, look, clock, writes, tracker } = await twoSources();
  a.labels = ["bug", label];
  await look();
  Object.assign(writes, { done: 0, ofTickets: 0, ofSources: 0 });
  tracker.asked.length = 0;

  for (let cycles = 0; cycles < 60; cycles += 1) {
    await clock.advance(minute);
    a.labels.reverse();
    await look();
  }

  expect(tracker.asked).toHaveLength(60);
  // The beginning and the end of each one.
  expect(writes).toMatchObject({ done: 120, ofTickets: 0, ofSources: 0 });
});

test("a label that goes away and comes back before anybody follows the ticket still withdraws the authorization", async () => {
  const { a, b, idA, idB, look, clock, follow, authorization, ticketOf } = await twoSources();
  const removed = {
    state: "withdrawn",
    fact: { code: "label-removed", text: "a label `ready-for-agent` foi retirada" },
  };
  a.labels = ["bug"];
  await look();
  // It holds already, before the loop follows it.
  expect(authorization(idA)).toEqual(removed);
  a.labels = [label];
  a.title = "Another title";
  await clock.advance(minute);
  await look();

  expect(authorization(idA)).toEqual(removed);
  expect(ticketOf(a)).toMatchObject({
    observations: 3,
    asksToEnter: true,
    page: { title: "Another title" },
    observation: { sentAt: at("10:01:00"), item: { labels: [label] } },
  });
  expect(await follow()).toEqual([[`ticket/${idA}`, "follow", "3"]]);
  expect(await follow()).toEqual([]);
  expect(authorization(idA)).toEqual(removed);
  expect(ticketOf(b)?.open?.withdrawal).toBeNull();
  expect(authorization(idB)).toEqual(authorized);
});

test("a ticket whose observation already withdraws when the unit opens is known by whoever follows it", async () => {
  const { a, admit, kept, look, follow, authorization } = await twoSources();
  a.isOpen = false;
  await look();
  const id = admit(a);
  kept.tickets.set(id, { ...kept.tickets.get(id)!, followed: 0 });

  await follow();
  expect(kept.tickets.get(id)?.open?.withdrawal?.code).toBe("ticket-closed");
  expect(authorization(id).state).toBe("withdrawn");
});

test("what the loop recorded in a ticket while GitHub answered is not lost", async () => {
  const { a, idA, kept, look, follow, tracker, ticketOf } = await twoSources();
  kept.tickets.set(idA, { ...ticketOf(a)!, followed: 0 });
  a.labels = [];
  tracker.wait = async () => {
    await follow();
  };
  await look();
  expect(ticketOf(a)).toMatchObject({ followed: 1, observations: 2 });
});

test("a reading kept in the future, from before the clock went back, does not refuse the ones of now", async () => {
  const { a, idA, look, clock, authorization, ticketOf, next } = await twoSources();
  clock.set(at("13:00:00"));
  a.title = "At 13:00";
  await look();
  expect(ticketOf(a)?.observation.sentAt).toBe(at("13:00:00"));

  clock.set(at("10:05:00"));
  a.labels = [];
  // The next cycle does not wait until 13:01 either.
  expect(next()).toBeUndefined();
  await look();
  expect(ticketOf(a)?.observation.sentAt).toBe(at("10:05:00"));
  expect(authorization(idA).state).toBe("withdrawn");
});

test("a fall after the clock went back does not leave the cycle to an instant of before", async () => {
  const { look, clock, tracker, create } = await twoSources();
  tracker.refuse = () => ({ kind: "limited", until: at("13:00:00") });
  await look();
  clock.set(at("09:00:00"));
  tracker.wait = () => Promise.reject(new Error("the process fell"));
  await expect(look()).rejects.toThrow("the process fell");
  expect(create().next()).toBe(at("09:01:00"));
});

test("what waited for an instant that the clock went away from does not wait for it again", async () => {
  const { a, b, look, clock, tracker, kept } = await twoSources();
  a.answer = "lost";
  tracker.refuse = (names) =>
    names.includes("acme/a#41") ? { kind: "failed", notBefore: at("11:00:00") } : null;
  b.repository.isVisible = false;
  await look();
  clock.set(at("10:30:00"));
  b.repository.isVisible = true;
  tracker.asked.length = 0;
  tracker.refuse = () => null;
  await look();
  // One of them is due, and the server asked for more time before the other.
  expect(tracker.asked.map(({ what }) => what)).toEqual(["acme/a", "acme/b"]);

  clock.set(at("09:00:00"));
  tracker.asked.length = 0;
  await look();
  expect(tracker.asked.map(({ what }) => what)).toEqual(["acme/a,acme/b", "acme/a#41"]);
  expect(Object.values(kept.cycle.unread)).toMatchObject([{ retryAt: at("09:02:00") }]);
});

test.for<[string, (issue: Issue) => void, code: string]>([
  ["transferred", (issue) => (issue.fate = "transferred"), "withdrawn"],
  ["deleted", (issue) => (issue.fate = "deleted"), "withdrawn"],
  ["there, although nothing comes", (issue) => (issue.answer = "lost"), "inconclusive"],
  [
    "of a repository without Issues",
    (issue) => (issue.repository.hasIssues = false),
    "inconclusive",
  ],
])("a ticket that comes null and is %s", async ([, change, state]) => {
  const { a, idA, look, clock, tracker, authorization, ticketOf, kept } = await twoSources();
  change(a);
  const alone = () =>
    tracker.asked
      .filter(({ what }) => what === "acme/a#41")
      .map(({ at: time }) => time.slice(11, 16));

  for (let minutes = 0; minutes <= 6; minutes += 1) {
    await look();
    expect(authorization(idA).state).toBe(state);
    await clock.advance(minute);
  }
  // What is gone is not asked for again; the rest is, by the series.
  expect(alone()).toEqual(state === "withdrawn" ? ["10:00"] : ["10:00", "10:01", "10:03"]);
  expect(Object.keys(kept.cycle.unread)).toEqual(state === "withdrawn" ? [] : [idA]);
  expect(ticketOf(a)?.page.reference).toBe("acme/a#41");
  expect(ticketOf(a)?.open?.withdrawal?.code).toBe(
    state === "withdrawn" ? "out-of-source" : undefined,
  );
});

test("an answer about another item is about nobody", async () => {
  const { a, idA, look, authorization, kept } = await twoSources();
  Object.assign(a, { id: "7", title: "Another item", labels: [] });
  await look();
  expect(authorization(idA)).toEqual(unread);
  expect(kept.tickets.get(idA)).toMatchObject({ observations: 1, page: { title: "Ticket 41" } });
});

test("a limit of GitHub is not a failure: the next reading leaves when it ends, but not before the cadence", async () => {
  const { clock, tracker, look, next, authorization, idA, idB, a, kept } = await twoSources();
  const limitedUntil = (time: string) => () => ({ kind: "limited", until: at(time) }) as const;
  a.labels = [];
  for (const [until, expected] of [
    ["10:30:00", "10:30:00"],
    ["10:30:20", "10:31:00"],
  ] as const) {
    tracker.refuse = limitedUntil(until);
    await look();
    expect(next()).toBe(at(expected));
    expect(kept.cycle.trouble?.failures).toBe(0);
    expect(authorization(idA)).toEqual(
      inconclusive(
        "rate-limited",
        `o GitHub limitou as chamadas até 2026-12-26 ${expected.slice(0, 5)} UTC`,
      ),
    );
    clock.set(at(expected));
  }

  // One that only reaches a part of the sources stays with them.
  tracker.refuse = () => failed;
  await look();
  await clock.advance(minute);
  tracker.refuse = (repositories) =>
    repositories.includes("acme/b") ? limitedUntil("10:40:00")() : null;
  await look();
  expect(authorization(idA).state).toBe("withdrawn");
  expect(authorization(idB).fact?.code).toBe("rate-limited");
  expect(kept.sources[1]?.trouble).toEqual({
    failures: 1,
    retryAt: at("10:40:00"),
    isLimited: true,
    readAt: at("09:59:00"),
  });
});

test("a server that says when to come back is not asked before, and a failure is not hidden by a limit", async () => {
  const { clock, tracker, look, next, kept } = await twoSources();
  tracker.refuse = () => ({ kind: "failed", notBefore: at("10:09:00") });
  await look();
  expect(next()).toBe(at("10:09:00"));
  clock.set(at("10:09:00"));
  tracker.refuse = (repositories) =>
    repositories.includes("acme/a") ? { kind: "limited", until: at("10:20:00") } : failed;
  await look();
  expect(kept.cycle.trouble).toEqual({
    failures: 2,
    retryAt: at("10:11:00"),
    isLimited: false,
    readAt: at("09:59:00"),
  });
});

test("a limit in the reading of one ticket does not count as a failure of it", async () => {
  const { a, idA, look, tracker, kept } = await twoSources();
  a.answer = "lost";
  tracker.refuse = (names) =>
    names.includes("acme/a#41") ? { kind: "limited", until: at("10:05:00") } : null;
  await look();
  expect(kept.cycle.unread).toEqual({
    [idA]: {
      failures: 0,
      retryAt: at("10:05:00"),
      isLimited: true,
      readAt: at("09:59:00"),
    },
  });
});

test("with a low quota nobody looks for tickets, and the observed ones are read anyway", async () => {
  const { a, b, idA, idB, look, clock, tracker, authorization, world, kept } = await twoSources();
  tracker.isQuotaLow = true;
  await look();
  expect(kept.cycle.isDiscoverySuspended).toBe(true);
  a.labels = [];
  // Nobody knows if its source would come.
  b.answer = "lost";
  const late = world.open(a.repository, 50, label);
  await clock.advance(minute);
  tracker.asked.length = 0;
  // GitHub does not say how much is left.
  tracker.isQuotaLow = null;
  await look();
  expect(tracker.asked).toEqual([{ at: at("10:01:00"), what: "2 tickets" }]);
  expect(authorization(idA).state).toBe("withdrawn");
  expect(authorization(idB)).toEqual(unread);
  expect(kept.cycle.isDiscoverySuspended).toBe(true);

  tracker.isQuotaLow = false;
  for (const _ of ["it is known again", "the discovery is back"]) {
    await clock.advance(minute);
    await look();
  }
  expect(kept.tickets.has(idOf(late))).toBe(true);
});

test("a source in trouble when the quota is low is read by its tickets alone", async () => {
  const { a, idA, look, clock, tracker, authorization, kept } = await twoSources();
  a.repository.isVisible = false;
  tracker.isQuotaLow = true;
  await look();
  await clock.advance(minute);
  a.repository.isVisible = true;
  await look();
  expect(kept.sources[0]?.trouble).toBeNull();
  expect(authorization(idA)).toEqual(authorized);
});

test("nothing is read while the Installation stops or has no Configuration, and a stop is not a failure", async () => {
  const { create, operatingCondition, pollingCadence, tracker, world, kept, writes, clock } =
    installation({ "acme/a": label });
  world.create("acme/a", 1);
  const { look, stopping, next } = create();
  operatingCondition.isStopping = true;
  await look();
  operatingCondition.isStopping = false;
  pollingCadence.values = null;
  await look();
  expect(tracker.asked).toEqual([]);
  expect(writes.done).toBe(0);
  expect(next()).toBeUndefined();

  pollingCadence.values = { seconds: 900 };
  tracker.refuse = () => failed;
  tracker.wait = async () => stopping.abort();
  await look();
  expect(kept.cycle).toMatchObject({ endedAt: null, trouble: null });
  tracker.asked.length = 0;
  await clock.advance(minute);
  await create().look();
  expect(tracker.asked).toEqual([]);
});

test("a stop while one ticket is read alone leaves the cycle to the next start", async () => {
  const { a, look, stopping, tracker, kept } = await twoSources();
  const before = kept.cycle;
  a.answer = "lost";
  tracker.refuse = (names) => {
    if (names.includes("acme/a#41")) stopping.abort();
    return null;
  };
  await look();
  expect(kept.cycle).toEqual({ ...before, startedAt: at("10:00:00") });
});

test("what GitHub had answered when the stop came is recorded", async () => {
  const { a, idA, look, stopping, tracker, authorization, kept } = await twoSources();
  a.labels = [];
  tracker.wait = async () => stopping.abort();
  await look();
  expect(authorization(idA).fact?.code).toBe("label-removed");
  expect(kept.cycle.endedAt).toBe(at("09:59:00"));
});

test("the end of each cycle tells the ceiling of the smallest scenario that is large enough", async () => {
  const { look, tracker } = await twoSources();
  await look();
  expect(tracker.cycles).toEqual([
    { startedAt: at("09:59:00"), endedAt: at("09:59:00"), hourlyCeiling: 120 },
    { startedAt: at("10:00:00"), endedAt: at("10:00:00"), hourlyCeiling: 120 },
  ]);
});
