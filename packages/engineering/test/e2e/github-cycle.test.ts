import { sampleDefinition } from "@factory/definition/api-test/definition-content";
import { expect, test, type TestContext, vi } from "vitest";
import { commentsIn, pullRequestsIn } from "../../src/adapters/records.ts";
import { noComment } from "../../src/domain/comment.ts";
import type { OwnPullRequest } from "../../src/domain/own-pull-request.ts";
import { addPullRequest, type PullRequestState } from "../doubles/github.ts";
import { engineeringFor } from "./engineering.ts";

const minute = 60_000;

/** So many units, each one with an open pull request, in so many repositories. Nobody read them yet, and the loop is on. */
async function following(t: TestContext, count: number, repositories: number) {
  const place = await engineeringFor(t);
  const { state, clock, database, definitionContent, module, provider, limiter, logged } = place;
  const { shop } = sampleDefinition().targets;
  state.repositories = Array.from({ length: repositories }, (_, index) => ({
    number: index + 1,
    node: `R_${index + 1}`,
    name: `acme/r${index}`,
    branches: { main: "a1" },
    pullRequests: [],
  }));
  const targets = Object.fromEntries(
    state.repositories.map(({ name }, index) => [`r${index}`, { ...shop!, repository: name }]),
  );
  const definition = sampleDefinition({ targets });
  definitionContent.keep(definition);
  const pullRequests = pullRequestsIn(database, clock);
  const comments = commentsIn(database, clock);
  const open: { readonly unit: string; readonly one: PullRequestState }[] = [];
  for (let index = 0; index < count; index += 1) {
    const repository = state.repositories[index % repositories]!;
    const unit = `${String(index).padStart(8, "0")}-0000-4000-8000-000000000000`;
    const target = `r${index % repositories}`;
    const what = { definition: definition.version, target, ticketSlug: "42", footer: "" };
    await module().workUnits.register({ unit, ...what });
    const one = addPullRequest(repository, { head: `factory/${index}` });
    const { number, node } = one;
    const url = `https://github.com/${repository.name}/pull/${number}`;
    pullRequests.save(unit, {
      tip: null,
      linked: { number, node, url, state: "open", readAt: null, merge: null },
    });
    // Only the cycles ask for something here: nobody writes in these any more.
    const blocked = { at: "2026-12-26T09:00:00.000Z", code: "comment-refused" } as const;
    comments.save(unit, { ...noComment, blocked });
    open.push({ unit, one });
  }
  const ownOf = (unit: string) => pullRequests.find(unit)!.linked!;
  let asked = 0;
  return {
    ...place,
    open,
    ownOf,
    /** Until the cycle of this minute ends. `read`: how many pull requests it brings. What it asks for is real I/O, and takes any time. */
    cycle: async (read = count) =>
      await vi.waitFor(
        () => {
          const at = clock.now().toString({ fractionalSecondDigits: 3 });
          expect(open.filter(({ unit }) => ownOf(unit).readAt === at)).toHaveLength(read);
          const [cycle] = database.read.all("SELECT started_at FROM cycle");
          expect(cycle).toEqual({ started_at: at });
          expect(limiter.usage().modules[0]?.hourlyCeiling).toBeDefined();
        },
        { timeout: 9_000, interval: 1 },
      ),
    /** What GitHub received since the last time, without the token. */
    asked: () => {
      const calls = provider.calls.filter(({ module: from }) => from !== null);
      return calls.slice(asked, (asked = calls.length));
    },
    expectSound: async () => {
      expect(provider.problems).toEqual([]);
      expect(logged).toEqual([]);
      expect((await place.module().engineeringFailures.list()).failures).toEqual([]);
      for (const row of database.read.all(
        "SELECT document, node, integration FROM pull_requests",
      )) {
        const { document, ...columns } = row;
        const { linked } = JSON.parse(String(document)) as OwnPullRequest;
        expect(columns).toEqual({
          node: linked!.node,
          integration: linked!.merge && "undetermined",
        });
      }
    },
  };
}
const pointsOf = (calls: readonly { readonly cost: number }[]) =>
  calls.reduce((sum, { cost }) => sum + cost, 0);

/** The points are the ones that GitHub charged for the same queries. */
test.for([
  { name: "E1", count: 3, repositories: 1, calls: 1, points: 1, ceiling: 120 },
  { name: "E2", count: 17, repositories: 6, calls: 1, points: 1, ceiling: 120 },
  { name: "E3", count: 50, repositories: 25, calls: 2, points: 2, ceiling: 240 },
])("$name: $calls requests and $points points in each cycle", async (scenario, t) => {
  const { count, repositories, calls, points, ceiling } = scenario;
  const place = await following(t, count, repositories);
  const { module, clock, cycle, asked, limiter, expectSound } = place;
  module().start();
  await cycle();
  asked();
  for (let times = 0; times < 10; times += 1) {
    await clock.advance(minute);
    await cycle();
  }
  const inTen = asked();
  expect(inTen).toHaveLength(10 * calls);
  expect(pointsOf(inTen)).toBe(10 * points);
  expect(new Set(inTen.map(({ purpose }) => purpose))).toEqual(new Set(["periodic"]));
  await vi.waitFor(() =>
    expect(limiter.usage().modules).toMatchObject([
      { module: "engineering", hourlyCeiling: ceiling, aboveCeiling: false },
    ]),
  );
  await expectSound();
});

test("one that GitHub does not show, and a request that fails whole: only who did not come stays as it was", async (t) => {
  const place = await following(t, 17, 6);
  const { module, state, clock, cycle, asked, provider, open, ownOf, logged, expectSound } = place;
  module().start();
  await cycle();
  const [first] = state.repositories;
  const [hidden] = first!.pullRequests.splice(0, 1);
  const { unit } = open.find(({ one }) => one === hidden)!;
  const before = ownOf(unit);
  for (const { one } of open) one.state = "merged";
  asked();
  await clock.advance(minute);
  await cycle(16);
  expect(asked()).toHaveLength(1);
  expect(ownOf(unit)).toEqual(before);
  const others = open.filter((other) => other.unit !== unit);
  for (const other of others) expect(ownOf(other.unit)).toMatchObject({ state: "merged" });
  expect(logged.splice(0)).toMatchObject([
    { code: "pull-requests-not-read", problems: [{ node: hidden!.node }] },
  ]);

  first!.pullRequests.unshift(hidden!);
  const broken = { module: "engineering", bucket: "graphql", times: 1 } as const;
  provider.trouble({ kind: "server-error", status: 502 }, broken);
  await clock.advance(minute);
  await cycle();
  // All together, and then one for each repository.
  expect(asked()).toHaveLength(1 + 6);
  expect(ownOf(unit)).toMatchObject({ state: "merged" });
  expect(logged.splice(0)).toMatchObject([
    { code: "pull-requests-not-read", reason: "server-error" },
  ]);
  await clock.advance(minute);
  await cycle();
  expect(asked()).toHaveLength(1);
  await expectSound();
});

test("the record of one is damaged while GitHub answers: the others are recorded, and it is not asked for again", async (t) => {
  const place = await following(t, 3, 1);
  const { module, clock, asked, provider, open, ownOf, database, logged } = place;
  provider.trouble({ kind: "late", ms: 5_000 }, { module: "engineering", times: 1 });
  module().start();
  await vi.waitFor(() => expect(asked()).toHaveLength(1), { timeout: 9_000, interval: 1 });
  const [broken, ...others] = open.map(({ unit }) => unit);
  database.transaction((db) =>
    db.run("UPDATE pull_requests SET document = 'x' WHERE id = ?", broken!),
  );
  const readAt = async (at: string) =>
    await vi.waitFor(() => expect(others.map((unit) => ownOf(unit).readAt)).toEqual([at, at]), {
      timeout: 9_000,
      interval: 1,
    });
  await clock.advance(5_000);
  await readAt("2026-12-26T10:00:00.000Z");
  expect(logged).toMatchObject([{ code: "pull-request-not-recorded", unit: broken }]);

  await clock.advance(55_000);
  await readAt("2026-12-26T10:01:00.000Z");
  const requests = asked().map(({ request }) => request.match(/node\(/g)!.length);
  expect(requests).toEqual([2]);
  const { failures, unreadable } = await module().engineeringFailures.list();
  expect([failures, unreadable]).toEqual([[], [{ what: "o PR", id: broken }]]);
});

test("a restart in the middle of a cycle, and two more in the same minute: one cycle", async (t) => {
  const place = await following(t, 3, 1);
  const { module, restart, clock, cycle, asked, provider, open, ownOf, expectSound } = place;
  provider.trouble({ kind: "late", ms: 5_000 }, { module: "engineering", times: 1 });
  module().start();
  await vi.waitFor(() => expect(asked()).toHaveLength(1), { timeout: 9_000, interval: 1 });
  for (const _ of [1, 2, 3]) {
    const again = await restart();
    again.start();
    await clock.advance(10_000);
  }
  expect(asked()).toEqual([]);
  for (const { unit } of open) expect(ownOf(unit)).toMatchObject({ state: "open", readAt: null });
  await clock.advance(30_000);
  await cycle();
  expect(asked()).toHaveLength(1);
  await expectSound();
});

test("without a pull request to read, nothing is asked", async (t) => {
  const place = await following(t, 1, 1);
  const { module, clock, asked, open, expectSound } = place;
  await module().workUnits.end({ unit: open[0]!.unit, endedAt: "2026-12-26T10:00:00.000Z" });
  module().start();
  for (let times = 0; times < 10; times += 1) await clock.advance(minute);
  expect(asked()).toEqual([]);
  await expectSound();
});
