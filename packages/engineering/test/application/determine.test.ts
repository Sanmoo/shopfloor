import { expect, test } from "vitest";
import { addPullRequest, type PullRequestState } from "../doubles/github.ts";
import { installation, minute, w1, w2 } from "./installation.ts";

const at = (time: string) => `2026-12-26T${time}.000Z`;
const undetermined = { kind: "undetermined" };
const integrated = { kind: "integrated" };
const elsewhere = { kind: "integrated-elsewhere", branch: "release" };

/** At 10:00, W1 and W2 have each one a pull request to `main`, whose tip is `a1`. The Installation has the repository, and nobody read them yet. */
function reviewing() {
  const place = installation();
  const { github, changes, pullRequests, local, clock, create, writes, observedIntegration } =
    place;
  const app = github.repositories[0]!;
  local.repositories.set(777, { objects: new Set(["a1"]), refs: new Map() });
  const [one, other] = [w1, w2].map((unit) => {
    const change = { ...changes.get(unit)!, identity: { number: 777, node: "R_777" } };
    changes.set(unit, change);
    const opened = addPullRequest(app, { head: change.branch });
    const { number, node, state } = opened;
    const url = `https://github.com/acme/app/pull/${number}`;
    const linked = { number, node, url, state, readAt: null, merge: null };
    pullRequests.set(unit, { tip: null, linked });
    return opened;
  }) as [PullRequestState, PullRequestState];
  /** What the loop does until nothing is left: the cycle, if it is time, and then the merges. */
  async function work(process = create()) {
    await process.observe();
    for (let looks = 0; looks < 3; looks += 1) await process.determine();
  }
  const read = async (...units: string[]) => {
    const answer = await create().integration.read({ units });
    return answer.units.map(({ integration }) => integration);
  };
  return {
    ...place,
    app,
    one,
    other,
    work,
    /** A minute later. */
    next: async (process = create()) => {
      await clock.advance(minute);
      await work(process);
    },
    read,
    /** Somebody merges it, and this is the commit. */
    merge: (merged: PullRequestState, commit: string | null, branch = "main") => {
      if (commit !== null) app.branches[branch] = commit;
      Object.assign(merged, { state: "merged", mergeCommit: commit, base: branch });
    },
    situationOf: async (unit = w1) => {
      const { changeSituation, readinessSituation } = create();
      const change = await changeSituation.read({ unit });
      const readiness = await readinessSituation.read({ unit });
      if (change.kind !== "known" || readiness.kind !== "known") throw new Error("not known");
      return { integration: readiness.integration, effects: change.effects };
    },
    told: () => observedIntegration.received.map(({ unit, branch }) => [unit, branch]),
    end: (unit: string) =>
      changes.set(unit, { ...changes.get(unit)!, endedAt: clock.now().toString() }),
    /** After this one, the process is another. */
    recover: () => (writes.last = Number.POSITIVE_INFINITY),
  };
}
type Place = ReturnType<typeof reviewing>;

test("the target has the commit: it is integrated, Steering is told once, and nobody reads it again", async () => {
  const {
    work,
    next,
    merge,
    one,
    situationOf,
    told,
    github,
    one: { node },
  } = reviewing();
  await work();
  expect(await situationOf()).toEqual({ integration: { kind: "open" }, effects: [] });
  merge(one, "a2");
  await next();
  expect(await situationOf()).toEqual({ integration: integrated, effects: [] });
  expect(told()).toEqual([[w1, null]]);
  github.asked!.splice(0);
  for (let times = 0; times < 3; times += 1) await next();
  expect(github.asked!.flat()).not.toContain(node);
  expect(told()).toEqual([[w1, null]]);
});

test("somebody changed where it goes before the merge: only the second cycle without the commit says so", async () => {
  const { work, next, merge, one, situationOf, told } = reviewing();
  await work();
  merge(one, "d1", "release");
  await next();
  const effect = { effect: `${w1}/integration`, type: "integration", since: at("10:01:00") };
  expect(await situationOf()).toEqual({
    integration: undetermined,
    effects: [{ ...effect, nextAt: at("10:02:00"), lastCheckedAt: at("10:01:00") }],
  });
  expect(told()).toEqual([]);
  await next();
  expect(await situationOf()).toEqual({ integration: elsewhere, effects: [] });
  expect(told()).toEqual([[w1, "release"]]);
});

test("the name of the branch proves nothing: it was merged into another one, and the target has it", async () => {
  const { next, merge, one, app, situationOf } = reviewing();
  merge(one, "a2", "release");
  app.branches["main"] = "a2";
  await next();
  expect(await situationOf()).toMatchObject({ integration: integrated });
});

test("the repository has another name, and the old one is of another: the target comes from the one of the merge", async () => {
  const { next, merge, one, app, github, told } = reviewing();
  merge(one, "a2");
  app.name = "acme/renamed";
  const branches = { main: "b1" };
  github.repositories.push({
    number: 888,
    node: "R_888",
    name: "acme/app",
    branches,
    pullRequests: [],
  });
  await next();
  expect(told()).toEqual([[w1, null]]);
});

test("the target comes only after the merge was seen, and it may take any time to have the commit", async () => {
  const { next, merge, one, app, situationOf, told } = reviewing();
  merge(one, "a2");
  app.branches["main"] = "a1";
  for (let times = 0; times < 5; times += 1) await next();
  expect(await situationOf()).toMatchObject({ integration: undetermined });
  app.branches["main"] = "a2";
  await next();
  expect(told()).toEqual([[w1, null]]);
});

test("for as long as the target moves without the commit, the Installation keeps only the last tip", async () => {
  const { next, merge, one, app, local, situationOf } = reviewing();
  merge(one, "x1");
  const tips = ["a2", "c1", "c2", "c3", "d1"];
  for (let times = 0; times < 20; times += 1) {
    app.branches["main"] = tips[times % tips.length]!;
    await next();
  }
  expect(await situationOf()).toMatchObject({ integration: undetermined });
  expect([...local.repositories.get(777)!.refs]).toEqual([["refs/targets/main", "d1"]]);
});

const silences: Readonly<
  Record<string, { set: (place: Place) => void; end: (place: Place) => void }>
> = {
  "GitHub does not show the pull request": {
    set: ({ github, one }) => github.halves!.add(one.node),
    end: ({ github }) => github.halves!.clear(),
  },
  "the target does not come": {
    set: ({ app }) => delete app.branches["main"],
    end: ({ app }) => (app.branches["main"] = "a2"),
  },
  "the limit of use is over": {
    set: ({ local }) =>
      local.troubles.push(
        ...Array.from({ length: 5 }, () => ({ kind: "limited", retryAt: at("11:00:00") }) as const),
      ),
    end: () => {},
  },
  "the history of the target cannot be read": {
    set: ({ local }) => (local.studying = "history"),
    end: ({ local }) => (local.studying = null),
  },
  "the Installation is stopping": {
    set: ({ operatingCondition }) => (operatingCondition.isStopping = true),
    end: ({ operatingCondition }) => (operatingCondition.isStopping = false),
  },
};
test.for(Object.keys(silences))(
  "%s: nobody knows where it is, for as long as it takes, and then it is integrated",
  async (name) => {
    const place = reviewing();
    const { next, merge, one, situationOf, told } = place;
    merge(one, "a2");
    place.app.branches["main"] = "a1";
    // One time, the target did not have it.
    await next();
    place.app.branches["main"] = "a2";
    silences[name]!.set(place);
    for (let times = 0; times < 5; times += 1) await next();
    const { integration, effects } = await situationOf();
    expect(integration).toEqual(undetermined);
    expect(effects).toMatchObject([{ type: "integration", since: at("10:01:00") }]);
    expect(told()).toEqual([]);
    silences[name]!.end(place);
    await next();
    expect(await situationOf()).toEqual({ integration: integrated, effects: [] });
    expect(told()).toEqual([[w1, null]]);
  },
);

test("without the repository here, nobody makes another copy, and nobody knows", async () => {
  const { next, merge, one, local, situationOf } = reviewing();
  merge(one, "a2");
  local.repositories.clear();
  for (let times = 0; times < 3; times += 1) await next();
  expect(await situationOf()).toMatchObject({ integration: undetermined });
  expect(local.repositories.size).toBe(0);
});

test("GitHub does not say which commit it is: nobody knows, until it does", async () => {
  const { next, merge, one, situationOf, read, told } = reviewing();
  merge(one, null);
  for (let times = 0; times < 3; times += 1) await next();
  const effect = { type: "integration", since: at("10:01:00"), lastCheckedAt: at("10:03:00") };
  expect(await situationOf()).toMatchObject({ integration: undetermined, effects: [effect] });
  expect(await read(w1)).toEqual([undetermined]);
  merge(one, "a2");
  await next();
  expect(told()).toEqual([[w1, null]]);
});

test("without the cadence, nobody reads it again", async () => {
  const { next, merge, one, situationOf, pollingCadence } = reviewing();
  merge(one, null);
  await next();
  pollingCadence.values = null;
  expect(await situationOf()).toMatchObject({ effects: [{ nextAt: null }] });
});

test("the Installation is stopping, and the reading had come: the loop waits to look at the target", async () => {
  const { create, merge, one, operatingCondition, told } = reviewing();
  merge(one, "a2");
  const process = create();
  await process.observe();
  operatingCondition.isStopping = true;
  expect(await process.determine()).toEqual([{ waitSeconds: 60 }]);
  operatingCondition.isStopping = false;
  await process.determine();
  // What was found out is told all the same.
  operatingCondition.isStopping = true;
  await process.determine();
  expect(told()).toEqual([[w1, null]]);
});

test("Steering fails: the outcome stays, and it is told until Steering answers", async () => {
  const { create, merge, one, observedIntegration, situationOf, told, pullRequests } = reviewing();
  merge(one, "a2");
  observedIntegration.failures = 2;
  const process = create();
  await process.observe();
  await process.determine();
  for (let times = 0; times < 2; times += 1) {
    await expect(process.determine()).rejects.toThrow("the integration was not recorded");
    expect(await situationOf()).toEqual({ integration: integrated, effects: [] });
  }
  // A publication records the tip while Steering answers.
  const hear = observedIntegration.integrated.bind(observedIntegration);
  observedIntegration.integrated = async (fact) => {
    pullRequests.set(w1, { ...pullRequests.get(w1)!, tip: "c2" });
    return await hear(fact);
  };
  await create().determine();
  await create().determine();
  expect(told()).toEqual([[w1, null]]);
  expect(pullRequests.get(w1)).toMatchObject({ tip: "c2", linked: { merge: { isTold: true } } });
});

test("while the target comes, the publication records a tip, and who stops records nothing", async () => {
  const { create, merge, one, local, pullRequests, situationOf } = reviewing();
  merge(one, "a2");
  const process = create();
  await process.observe();
  const before = pullRequests.get(w1)!;
  local.wait = async () => process.stop();
  await process.determine();
  expect(pullRequests.get(w1)).toBe(before);

  local.wait = async () => void pullRequests.set(w1, { ...pullRequests.get(w1)!, tip: "c2" });
  await create().determine();
  expect(pullRequests.get(w1)).toMatchObject({ tip: "c2", linked: { state: "merged" } });
  expect(await situationOf()).toMatchObject({ integration: integrated });
});

test("a reading that comes while the target does is looked for too, and the loop sees that it is another", async () => {
  const { create, merge, one, local, pullRequests } = reviewing();
  merge(one, "d1", "release");
  const process = create();
  await process.observe();
  expect(process.marks()).toEqual([at("10:00:00")]);
  local.wait = async () => {
    const own = pullRequests.get(w1)!;
    pullRequests.set(w1, { ...own, linked: { ...own.linked!, readAt: at("10:00:05") } });
  };
  await process.determine();
  expect(process.marks()).toEqual([at("10:00:05")]);
});

test.for([
  { outcome: "integrated", commit: "a2", branch: "main" },
  { outcome: "integrated-elsewhere", commit: "d1", branch: "release" },
])(
  "a fall after each write, $outcome: the same outcome, and only one fact for Steering",
  async (given) => {
    const { outcome, commit, branch } = given;
    /** Falls after so many writes, and begins again. Answers how many there are. */
    async function fallAfter(last: number) {
      const place = reviewing();
      const { merge, one, writes, next, situationOf, told, recover } = place;
      merge(one, commit, branch);
      writes.last = last;
      await next().catch(() => undefined);
      await next().catch(() => undefined);
      const { done } = writes;
      recover();
      for (let times = 0; times < 3; times += 1) await next();
      expect(await situationOf()).toMatchObject({ integration: { kind: outcome }, effects: [] });
      // Only a fall between the answer and its record repeats it.
      const facts = told().map((fact) => JSON.stringify(fact));
      expect(new Set(facts)).toEqual(
        new Set([JSON.stringify([w1, branch === "main" ? null : branch])]),
      );
      expect(facts.length).toBeLessThanOrEqual(2);
      return done;
    }
    const all = await fallAfter(Number.POSITIVE_INFINITY);
    expect(all).toBeGreaterThan(5);
    for (let last = 0; last < all; last += 1) await fallAfter(last);
  },
);

test("asked now: each one as it is on GitHub, and a merge found there is told too", async () => {
  const { work, clock, merge, one, other, read, create, told, woken, github } = reviewing();
  await work();
  await clock.advance(1000);
  other.state = "closed";
  merge(one, "a2");
  github.asked!.splice(0);
  expect(await read(w2, w1)).toEqual([{ kind: "closed" }, integrated]);
  expect(github.asked).toEqual([[other.node, one.node]]);
  expect(woken).toContain(`unit/${w1}`);
  await create().determine();
  expect(told()).toEqual([[w1, null]]);
});

test("canceled at 10:00 with the pull request open, merged at 12:00, and asked at 13:00: it is integrated, and told once", async () => {
  const { work, next, end, clock, merge, one, read, create, told, situationOf, other } =
    reviewing();
  await work();
  end(w1);
  other.state = "closed";
  await clock.advance(120 * minute);
  merge(one, "a2");
  for (let times = 0; times < 60; times += 1) await next();
  // No cycle reads it.
  expect(await situationOf()).toMatchObject({ integration: { kind: "open" } });
  expect(await read(w1)).toEqual([integrated]);
  await create().determine();
  expect(await read(w1)).toEqual([integrated]);
  await next();
  expect(told()).toEqual([[w1, null]]);
});

test("asked many times in a minute, without the commit in the target: only another cycle denies it", async () => {
  const { work, end, clock, merge, one, read, next, told } = reviewing();
  await work();
  end(w1);
  merge(one, "d1", "release");
  for (let times = 0; times < 9; times += 1) {
    await clock.advance(5_000);
    expect(await read(w1)).toEqual([undetermined]);
  }
  await next();
  expect(await read(w1)).toEqual([elsewhere]);
  expect(told()).toEqual([[w1, "release"]]);
});

test("what cannot be read now is not what it was: nobody knows", async () => {
  const { work, clock, read, one, other, github, operatingCondition, pullRequests, logged } =
    reviewing();
  const unknown = { kind: "inconclusive" };
  await work();
  await clock.advance(1000);
  github.halves!.add(one.node);
  expect(await read(w1, w2)).toEqual([unknown, { kind: "open" }]);
  github.halves!.clear();

  const save = pullRequests.set.bind(pullRequests);
  other.state = "closed";
  await clock.advance(1000);
  pullRequests.set = (unit, own) => {
    if (unit === w2) throw new Error("the disk is full");
    return save(unit, own);
  };
  expect(await read(w1, w2)).toEqual([{ kind: "open" }, unknown]);
  expect(logged).toMatchObject([{ unit: w2, error: { message: "the disk is full" } }]);
  pullRequests.set = save;

  github.isDown = true;
  expect(await read(w1, w2)).toEqual([unknown, unknown]);
  github.isDown = false;
  operatingCondition.isStopping = true;
  github.asked!.splice(0);
  expect(await read(w1, w2)).toEqual([unknown, unknown]);
  expect(github.asked).toEqual([]);
});

test("the clock goes back a little while GitHub answers: the one of before is not an answer of now", async () => {
  const { work, clock, read, one, github } = reviewing();
  await work();
  one.state = "closed";
  clock.set(at("09:59:50"));
  // After it was sent, and before it is recorded.
  github.halves!.has = () => {
    clock.set(at("10:00:05"));
    return false;
  };
  expect(await read(w1)).toEqual([{ kind: "inconclusive" }]);
  await clock.advance(1000);
  expect(await read(w1)).toEqual([{ kind: "closed" }]);
});

test("a defect while the target of one is looked at does not hold the others", async () => {
  const { merge, one, other, app, read, local, logged } = reviewing();
  merge(one, "a2");
  merge(other, "a2");
  app.branches["main"] = "a2";
  let looks = 0;
  local.wait = async () => {
    if ((looks += 1) === 1) throw new Error("broken");
  };
  expect(await read(w1, w2)).toEqual([undetermined, integrated]);
  expect(logged).toMatchObject([{ unit: w1, error: { message: "broken" } }]);
});

test("without a pull request, or with the outcome known, nothing is asked; a unit that nobody registered is a defect", async () => {
  const { next, merge, one, read, github, pullRequests, changes, operatingCondition } = reviewing();
  merge(one, "a2");
  await next();
  const units = Array.from({ length: 98 }, (_, index) => `without-${index}`);
  for (const unit of units) changes.set(unit, changes.get(w2)!);
  pullRequests.delete(w2);
  github.asked!.splice(0);
  operatingCondition.isStopping = true;
  const none = { kind: "no-pull-request" };
  expect(await read(w1, w2, ...units)).toEqual([integrated, none, ...units.map(() => none)]);
  expect(github.asked).toEqual([]);
  await expect(read("nobody")).rejects.toThrow("the unit nobody does not exist");
});

test("many merged at once: the target comes to one at a time", async () => {
  const { merge, one, other, next, read, local, told } = reviewing();
  merge(one, "a2");
  merge(other, "a2");
  let now = 0;
  const together: number[] = [];
  local.wait = async () => {
    together.push((now += 1));
    await new Promise((resolve) => setImmediate(resolve));
    now -= 1;
  };
  await next();
  expect(together).toEqual([1, 1]);
  expect(told()).toHaveLength(2);
  expect(await read(w1, w2)).toEqual([integrated, integrated]);
});

test("a request that fails is made again for each repository, and not for each pull request", async () => {
  const { changes, pullRequests, read, github, one, other } = reviewing();
  const shop = { number: 888, node: "R_888", name: "acme/shop", branches: {}, pullRequests: [] };
  github.repositories.push(shop);
  const { number, node, state } = addPullRequest(shop, { head: "x" });
  changes.set("w3", { ...changes.get(w1)!, repository: "acme/shop" });
  const linked = { number, node, url: "x", state, readAt: null, merge: null };
  pullRequests.set("w3", { tip: null, linked });
  github.breaking!.add(node);
  const open = { kind: "open" };
  expect(await read(w1, w2, "w3")).toEqual([open, open, { kind: "inconclusive" }]);
  const ofApp = [one.node, other.node];
  expect(github.asked).toEqual([[...ofApp, node], ofApp, [node]]);
});

test("GitHub fails when it is asked for many, and the cycles wait to divide: a reading of now divides, and changes nothing for them", async () => {
  const { work, next, read, github } = reviewing();
  const requests = () => github.asked!.splice(0).length;
  github.most = 1;
  await work();
  await next();
  requests();
  await next();
  expect(requests()).toBe(1);
  expect(await read(w1, w2)).toEqual([{ kind: "open" }, { kind: "open" }]);
  expect(requests()).toBe(1 + 2);
  await next();
  expect(requests()).toBe(1 + 2);
  await next();
  expect(requests()).toBe(1);
});

test("one request has at most 25: a hundred take four", async () => {
  const { app, changes, pullRequests, read, github } = reviewing();
  const units = Array.from({ length: 100 }, (_, index) => `many-${index}`);
  for (const unit of units) {
    changes.set(unit, changes.get(w1)!);
    const { number, node, state } = addPullRequest(app, { head: unit });
    const linked = { number, node, url: "x", state, readAt: null, merge: null };
    pullRequests.set(unit, { tip: null, linked });
  }
  expect(await read(...units)).toEqual(units.map(() => ({ kind: "open" })));
  expect(github.asked!.map((nodes) => nodes.length)).toEqual([25, 25, 25, 25]);
});
