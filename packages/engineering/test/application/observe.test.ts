import { expect, test } from "vitest";
import { addPullRequest, type PullRequestState } from "../doubles/github.ts";
import { installation, minute, w1 } from "./installation.ts";

const at = (time: string) => `2026-12-26T${time}.000Z`;
const second = 1000;

/** At 10:00, one unit for each name, with an open pull request in that repository that nobody read yet. */
function following(...names: readonly string[]) {
  const place = installation();
  const { github, changes, pullRequests, clock, create, kept } = place;
  const change = changes.get(w1)!;
  changes.clear();
  github.repositories = [...new Set(names)].map((name, index) => ({
    number: index + 1,
    node: `R_${index + 1}`,
    name: `acme/${name}`,
    branches: { main: "a1" },
    pullRequests: [],
  }));
  const units = names.map((name, index) => {
    const repository = github.repositories.find((each) => each.name === `acme/${name}`)!;
    const one = addPullRequest(repository, { head: `factory/${index}` });
    const { number, node, state } = one;
    const unit = `w${String(index).padStart(3, "0")}`;
    const url = `https://github.com/acme/${name}/pull/${number}`;
    changes.set(unit, { ...change, repository: `acme/${name}`, branch: one.head });
    pullRequests.set(unit, {
      tip: null,
      linked: { number, node, url, state, readAt: null, merge: null },
    });
    return { unit, one };
  });
  const situationOf = async (unit: string) => {
    const { changeSituation, readinessSituation } = create();
    const change_ = await changeSituation.read({ unit });
    const readiness = await readinessSituation.read({ unit });
    if (change_.kind !== "known" || readiness.kind !== "known") throw new Error("not known");
    const { readAt, pullRequest } = change_;
    return { state: readiness.state, integration: readiness.integration.kind, readAt, pullRequest };
  };
  return {
    ...place,
    units,
    situationOf,
    /** The state of each one and when it was read, in order. */
    known: () =>
      [...pullRequests.values()].map(({ linked }) => `${linked!.state} ${linked!.readAt}`),
    /** The pull requests of each request since the last time. */
    requests: () => github.asked!.splice(0),
    /** A minute later. */
    next: async (process = create()) => {
      await clock.advance(minute);
      return await process.observe();
    },
    /** When the next cycle may start, if anything is in trouble. */
    retryAt: () => kept.cycle.trouble?.retryAt,
  };
}
type Place = ReturnType<typeof following>;
type State = PullRequestState["state"];

test("each cycle brings what people did: who asks knows it, and when it was read", async () => {
  const { create, next, units, situationOf, github, ceilings } = following("a", "a", "b");
  const [first, second_, third] = units;
  const none = { state: "open", integration: "open", readAt: null };
  expect(await situationOf(first!.unit)).toMatchObject(none);
  expect(await create().observe()).toBeUndefined();
  for (const { unit } of units)
    expect(await situationOf(unit)).toMatchObject({ ...none, readAt: at("10:00:00") });

  first!.one.state = "closed";
  second_!.one.state = "merged";
  github.repositories[1]!.name = "acme/renamed";
  await next();
  const readAt = at("10:01:00");
  const closed = { state: "closed", integration: "closed", readAt };
  expect(await situationOf(first!.unit)).toMatchObject(closed);
  const merged = { state: "integrated", integration: "undetermined", readAt };
  expect(await situationOf(second_!.unit)).toMatchObject(merged);
  const pullRequest = { number: 1, url: "https://github.com/acme/renamed/pull/1" };
  expect(await situationOf(third!.unit)).toMatchObject({ state: "open", readAt, pullRequest });

  first!.one.state = "open";
  await next();
  expect(await situationOf(first!.unit)).toMatchObject({ state: "open", readAt: at("10:02:00") });
  expect(ceilings).toEqual([120, 120, 120]);
});

const nothings: Readonly<Record<string, (place: Place) => unknown>> = {
  "GitHub does not answer": ({ github }) => (github.isDown = true),
  "the limit of use is over": ({ github }) => (github.limitedUntil = at("10:30:00")),
  "they come by halves": ({ github, units }) =>
    units.forEach(({ one }) => github.halves!.add(one.node)),
  "GitHub does not find them": ({ github }) => (github.repositories = []),
  "the Installation is stopping": ({ operatingCondition }) =>
    (operatingCondition.check = async ({ act }) => ({
      kind: act === "observe" ? "withheld" : "allowed",
    })),
  "nobody configured the cadence": ({ pollingCadence }) => (pollingCadence.values = null),
};
test.for(Object.keys(nothings))("%s: nothing changes in what is known", async (name) => {
  const place = following("a", "a", "b");
  const { units, create, next, known, pullRequests } = place;
  units.forEach(({ one }, index) => (one.state = (["open", "closed", "merged"] as const)[index]!));
  await create().observe();
  const before = new Map(pullRequests);
  const readAt = at("10:00:00");
  expect(known()).toEqual([`open ${readAt}`, `closed ${readAt}`, `merged ${readAt}`]);
  // What nobody can see happens all the same.
  units.forEach(({ one }, index) => (one.state = (["merged", "open", "closed"] as const)[index]!));
  nothings[name]!(place);
  for (let times = 0; times < 5; times += 1) await next();
  expect(pullRequests).toEqual(before);
});

test.for<[before: State, shown: State, after: State]>([
  ["open", "closed", "open"],
  ["closed", "open", "closed"],
  ["merged", "open", "merged"],
  ["merged", "closed", "merged"],
  ["open", "merged", "open"],
])("it was %s, and a reading that left before says %s: it stays %s", async (given) => {
  const [before, shown, after] = given;
  const { create, units, github, clock, pullRequests, known, writes } = following("a");
  const [{ unit, one }] = units as [(typeof units)[0]];
  one.state = shown;
  // While the answer comes, somebody else reads it.
  github.onTheWay = async () => {
    await clock.advance(5 * second);
    const own = pullRequests.get(unit)!;
    const readAt = at("10:00:01");
    pullRequests.set(unit, { ...own, linked: { ...own.linked!, state: before, readAt } });
  };
  await create().observe();
  expect(known()).toEqual([`${after} ${at("10:00:01")}`]);
  // Only the cycle, when it began and when it ended.
  expect(writes.done).toBe(2);
});

test("GitHub shows for some time what it was: a merge stays, and the rest is right when GitHub is", async () => {
  const { next, units, github, known } = following("a", "a");
  const [merged, closed] = units.map(({ one }) => one);
  const [repository] = github.repositories;
  const before = repository!.pullRequests.map((one) => ({ ...one }));
  merged!.state = "merged";
  closed!.state = "closed";
  await next();
  github.stale = { branches: {}, pullRequests: before };
  await next();
  expect(known()).toEqual([`merged ${at("10:01:00")}`, `open ${at("10:02:00")}`]);
  github.stale = undefined;
  await next();
  expect(known()).toEqual([`merged ${at("10:03:00")}`, `closed ${at("10:03:00")}`]);
});

test("a publication records the tip while GitHub answers: the reading does not take it away", async () => {
  const { create, units, github, pullRequests } = following("a");
  const [{ unit, one }] = units as [(typeof units)[0]];
  one.state = "closed";
  github.onTheWay = () => pullRequests.set(unit, { ...pullRequests.get(unit)!, tip: "c2" });
  await create().observe();
  expect(pullRequests.get(unit)).toMatchObject({ tip: "c2", linked: { state: "closed" } });
});

test("the clock goes back an hour: the readings go on, and nothing that is merged comes back", async () => {
  const { next, units, clock, known } = following("a", "a");
  units[0]!.one.state = "merged";
  await next();
  units[1]!.one.state = "closed";
  clock.set(at("09:00:00"));
  await next();
  expect(known()).toEqual([`merged ${at("09:01:00")}`, `closed ${at("09:01:00")}`]);
});

test("who is followed: a unit that goes on, or one that was merged", async () => {
  const { next, units, changes, requests, pullRequests } = following("a", "a", "a");
  const [goesOn, ended, merged] = units;
  merged!.one.state = "merged";
  await next();
  for (const { unit } of [ended!, merged!])
    changes.set(unit, { ...changes.get(unit)!, endedAt: at("10:01:30") });
  ended!.one.state = "merged";
  requests();
  await next();
  expect(requests()).toEqual([[goesOn!.one.node, merged!.one.node]]);
  // Only the last reading, which was before the end.
  expect(pullRequests.get(ended!.unit)).toMatchObject({ linked: { state: "open" } });
});

test("without any to read, nobody asks for anything", async () => {
  const { create, github, kept, ceilings } = installation();
  expect(await create().observe()).toEqual({ waitSeconds: 60 });
  expect([github.asked, kept.cycle.startedAt, ceilings]).toEqual([[], null, []]);
});

test("who looks before the time waits, at most a minute at once, for the cadence of now", async () => {
  const { create, clock, pollingCadence, requests } = following("a");
  const { observe } = create();
  await observe();
  await clock.advance(20 * second);
  expect(await observe()).toEqual({ waitSeconds: 40 });
  pollingCadence.values = { seconds: 90 };
  expect(await observe()).toEqual({ waitSeconds: 60 });
  await clock.advance(minute);
  expect(await observe()).toEqual({ waitSeconds: 10 });
  expect(requests()).toHaveLength(1);
  await clock.advance(10 * second);
  await observe();
  expect(requests()).toHaveLength(1);
});

test.for([
  { count: 1, calls: 1 },
  { count: 50, calls: 2 },
  { count: 500, calls: 20 },
])("$count pull requests take $calls requests, two at a time", async ({ count, calls }) => {
  const names = Array.from({ length: count }, (_, index) => `r${index % 25}`);
  const { create, github, requests, clock, known } = following(...names);
  let now = 0;
  let most = 0;
  github.onTheWay = async () => {
    most = Math.max(most, (now += 1));
    await clock.sleep(second);
    now -= 1;
  };
  const cycle = create().observe();
  await clock.advance(calls * second);
  await cycle;
  expect(most).toBe(Math.min(2, calls));
  const asked = requests();
  expect(asked).toHaveLength(calls);
  expect(new Set(asked.flat()).size).toBe(count);
  expect(known().every((each) => each.startsWith("open 2026"))).toBe(true);
});

test("one that makes every request fail: the others come in the same cycle, and then it goes alone", async () => {
  const { next, units, github, requests, known, kept } = following("a", "a", "b", "c");
  const [bad, ...others] = units.map(({ one }) => one);
  github.breaking!.add(bad!.node);
  for (const one of others) one.state = "merged";
  await next();
  // By the repositories.
  const all = units.map(({ one }) => one.node);
  const [inA, ofB, ofC] = [all.slice(0, 2), [all[2]], [all[3]]];
  expect(requests()).toEqual([all, inA, ofB, ofC]);
  expect(known().map((each) => each.split(" ")[0])).toEqual(["open", "open", "merged", "merged"]);
  // And now by the pull requests of that one.
  await next();
  expect(requests()).toEqual([[...ofB, ...ofC], inA, [all[0]], [all[1]]]);
  expect(known().map((each) => each.split(" ")[0])).toEqual(["open", "merged", "merged", "merged"]);
  expect(Object.keys(kept.cycle.apart)).toEqual([bad!.node]);
  // From here on it costs one request, less and less often.
  const together = all.slice(1);
  const sizes: number[] = [];
  for (let times = 0; times < 8; times += 1) {
    await next();
    const asked = requests();
    expect(asked[0]).toEqual(together);
    sizes.push(asked.length);
  }
  expect(sizes).toEqual([2, 1, 2, 1, 1, 1, 2, 1]);

  github.breaking!.clear();
  bad!.state = "closed";
  for (let times = 0; times < 8; times += 1) await next();
  expect(known()[0]).toMatch(/^closed /);
  expect(requests().at(-1)).toEqual(all);
  expect(kept.cycle).toMatchObject({ trouble: null, apart: {} });
});

test("GitHub fails whenever it is asked for many: the parts come, less and less often, and do not use up the limit", async () => {
  const names = Array.from({ length: 50 }, () => "a");
  const { next, github, requests, known } = following(...names);
  github.most = 20;
  const sizes: number[] = [];
  for (let times = 0; times < 60; times += 1) {
    await next();
    sizes.push(requests().length);
  }
  const divided = sizes.flatMap((size, index) => (size > 2 ? [index + 1] : []));
  expect(divided).toEqual([1, 2, 4, 8, 16, 32, 48]);
  expect(Math.max(...sizes)).toBe(2 + 50);
  expect(known()).toEqual(Array(50).fill(`open ${at("10:48:00")}`));
});

test("GitHub is down: the tries go apart from each other, and the first one that comes puts all back", async () => {
  const { create, clock, github, requests, retryAt, known } = following("a", "a", "b");
  github.isDown = true;
  for (const time of ["10:01", "10:03", "10:07", "10:15", "10:30", "10:45"]) {
    await create().observe();
    // All together, and then once for each repository.
    expect(requests().map(({ length }) => length)).toEqual([3, 2, 1]);
    expect(retryAt()).toBe(at(`${time}:00`));
    clock.set(at(`${time.slice(0, 3)}${String(Number(time.slice(3)) - 1).padStart(2, "0")}:30`));
    expect(await create().observe()).toEqual({ waitSeconds: 30 });
    expect(requests()).toEqual([]);
    clock.set(at(`${time}:00`));
  }
  github.isDown = false;
  await create().observe();
  expect(known()).toEqual(Array(3).fill(`open ${at("10:45:00")}`));
  expect(retryAt()).toBeUndefined();
});

test("the limit of use is over: nothing is asked until the instant that GitHub says", async () => {
  const { create, clock, github, requests, retryAt, next } = following("a", "b");
  github.limitedUntil = at("10:20:00");
  await create().observe();
  expect(requests()).toHaveLength(1);
  expect(retryAt()).toBe(at("10:20:00"));
  clock.set(at("10:19:00"));
  expect(await create().observe()).toEqual({ waitSeconds: 60 });
  expect(requests()).toEqual([]);
  await next();
  expect(requests()).toHaveLength(1);
  expect(retryAt()).toBeUndefined();
});

test("one that cannot be recorded does not hold the others", async () => {
  const { create, units, pullRequests, known, logged, requests, next } = following("a", "a", "b");
  const [, broken] = units;
  const set = pullRequests.set.bind(pullRequests);
  pullRequests.set = (unit, own) => {
    if (unit === broken!.unit) throw new Error("broken");
    return set(unit, own);
  };
  await create().observe();
  expect(known()).toEqual([`open ${at("10:00:00")}`, "open null", `open ${at("10:00:00")}`]);
  expect(logged).toEqual([{ unit: broken!.unit, error: new Error("broken") }]);
  requests();
  await next();
  expect(known()[0]).toBe(`open ${at("10:01:00")}`);
  expect(requests()).toHaveLength(1);
});

test("a stop in the middle: what came is recorded, and the rest is not a failure", async () => {
  const names = Array.from({ length: 75 }, () => "a");
  const { create, units, github, known, kept, ceilings } = following(...names);
  for (const { one } of units) one.state = "closed";
  const process = create();
  github.onTheWay = () => process.stop();
  await process.observe();
  expect(known().filter((each) => each.startsWith("closed"))).toHaveLength(25);
  expect(kept.cycle).toMatchObject({ startedAt: at("10:00:00"), trouble: null, apart: {} });
  expect(ceilings).toEqual([]);
});

/** A cycle with something of each kind: one of each state, one that makes the others fail. */
function mixed() {
  const place = following("a", "a", "b", "c");
  const { units, github } = place;
  const [closed, merged, open, bad] = units.map(({ one }) => one);
  closed!.state = "closed";
  merged!.state = "merged";
  github.breaking!.add(bad!.node);
  return { ...place, open };
}
const writesOfOne = 5;
test("a cycle has as many writes as the falls below", async () => {
  const { create, writes } = mixed();
  await create().observe();
  expect(writes.done).toBe(writesOfOne);
});
test.for(Array.from({ length: writesOfOne }, (_, index) => index))(
  "a fall after %s writes: nothing false is known, one cycle in the minute, and the next one brings all",
  async (last) => {
    const { create, writes, known, clock, requests } = mixed();
    writes.last = last;
    await expect(
      create()
        .observe()
        .then(() => create().observe()),
    ).rejects.toThrow("fell");
    const allowed = [/^open null$|^closed/, /^open null$|^merged/, /^open/, /^open null$/];
    known().forEach((each, index) => expect(each).toMatch(allowed[index]!));

    writes.last = Number.POSITIVE_INFINITY;
    requests();
    // Two starts in the same minute.
    for (const _ of [1, 2]) {
      await clock.advance(10 * second);
      await create().observe();
    }
    // Without the first write, no cycle began.
    expect(requests()).toHaveLength(last === 0 ? 4 : 0);
    await clock.advance(minute);
    await create().observe();
    expect(known().map((each) => each.split(" ")[0])).toEqual(["closed", "merged", "open", "open"]);
  },
);
