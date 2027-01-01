import { runGit } from "@factory/shared/command";
import { expect, test, type TestContext, vi } from "vitest";
import {
  pullRequestIntegrationContractTests,
  pullRequestIntegrationStandIn,
  type Shown,
} from "../../api-test/pull-request-integration.ts";
import type { Integration } from "../../src/api/types.ts";
import { changesIn, cycleIn } from "../../src/adapters/records.ts";
import { noCycle } from "../../src/domain/cycle.ts";
import type { PullRequestState } from "../doubles/github.ts";
import { commitTo, git, mergeTo, refsOf } from "../git.ts";
import { programOf, w1 } from "./engineering.ts";
import { merging } from "./merging.ts";

const unitOf = (index: number) => `${String(index).padStart(8, "0")}-0000-4000-8000-000000000000`;

pullRequestIntegrationContractTests("stand-in", async () => {
  const standIn = pullRequestIntegrationStandIn();
  const { kept } = standIn;
  const units = Array.from({ length: 100 }, (_, index) => unitOf(index));
  for (const unit of units) kept.set(unit, { kind: "no-pull-request" });
  const elsewhere = { kind: "integrated-elsewhere", branch: "release/2.x" } as const;
  const seen: Readonly<Record<Shown, Integration>> = {
    open: { kind: "open" },
    closed: { kind: "closed" },
    merged: { kind: "integrated" },
    "merged-elsewhere": { kind: "undetermined" },
    "without-commit": { kind: "undetermined" },
    hidden: { kind: "inconclusive" },
  };
  const waiting = new Set<string>();
  return {
    open: async () => standIn,
    units,
    async show(unit, now) {
      if (kept.get(unit)!.kind.startsWith("integrated")) return;
      kept.set(unit, seen[now]);
      if (now === "merged-elsewhere") waiting.add(unit);
    },
    end: async () => {},
    nextCycle: async () => waiting.forEach((unit) => kept.set(unit, elsewhere)),
    readings: () => standIn.readings,
  };
});

pullRequestIntegrationContractTests("real", async (t) => {
  const place = await merging(t);
  const { register, open, path, state, clock, provider, database, restart, module } = place;
  const units = [w1, ...Array.from({ length: 99 }, (_, index) => unitOf(index))];
  for (const [index, unit] of units.slice(1).entries()) await register(unit, `${index}`);
  await git(path, ["branch", "release/2.x"]);
  // Only who asks reads them.
  await module().stop();
  const shown = new Map<string, PullRequestState>();
  const [{ pullRequests }] = state.repositories as [(typeof state.repositories)[0]];
  return {
    open: async () => (await restart()).pullRequestIntegration,
    units,
    async show(unit, now) {
      // Each reading is of another instant.
      await clock.advance(1);
      const one = shown.get(unit) ?? (await open(unit));
      shown.set(unit, one);
      const into = now === "merged-elsewhere" ? "release/2.x" : "main";
      if (now === "hidden") pullRequests.splice(pullRequests.indexOf(one), 1);
      else if (now === "open" || now === "closed") one.state = now;
      else {
        const commit = await mergeTo(path, `refs/heads/${into}`, `refs/heads/${one.head}`, "merge");
        const mergeCommit = now === "without-commit" ? null : commit;
        Object.assign(one, { state: "merged", base: into, mergeCommit });
      }
    },
    end: async (unit) => {
      const endedAt = clock.now().toString();
      await place.module().workUnits.end({ unit, endedAt });
    },
    async nextCycle() {
      await clock.advance(60_000);
      const startedAt = clock.now().toString({ fractionalSecondDigits: 3 });
      cycleIn(database).save({ ...noCycle, startedAt });
    },
    readings: () =>
      provider.calls
        .filter(({ purpose }) => purpose === "on-demand")
        .reduce((sum, { request }) => sum + request.match(/node\(/g)!.length, 0),
  };
});

/** What a person does to bring the branch. Answers the commit that GitHub says that did it, and which branch the pull request went to. */
type Act = (path: string, head: string) => Promise<{ commit: string; base: string }>;
const main = "refs/heads/main";
const release = "refs/heads/release/2.x";
const straight: Readonly<Record<string, Act>> = {
  "a merge": async (path, head) => ({
    commit: await mergeTo(path, main, head, "merge"),
    base: "main",
  }),
  "a squash": async (path, head) => ({
    commit: await mergeTo(path, main, head, "squash"),
    base: "main",
  }),
  "a rebase": async (path, head) => ({
    commit: await mergeTo(path, main, head, "rebase"),
    base: "main",
  }),
};
const withOthers: Readonly<Record<string, Act>> = {
  "the merge queue, in a branch of its own, with another one after it": async (path, head) => {
    const queue = "refs/heads/gh-readonly-queue/main/pr-1";
    await git(path, ["update-ref", queue, main]);
    const commit = await mergeTo(path, queue, head, "merge");
    await commitTo(path, queue, "another one", "another.txt");
    await git(path, ["update-ref", main, queue]);
    await git(path, ["update-ref", "-d", queue]);
    return { commit, base: "main" };
  },
  "a merge by hand, pushed with another commit over it": async (path, head) => {
    const commit = await mergeTo(path, main, head, "merge");
    await commitTo(path, main, "by hand", "hand.txt");
    return { commit, base: "main" };
  },
  "a merge into another branch, which was merged into the target": async (path, head) => {
    const other = "refs/heads/other";
    await git(path, ["update-ref", other, main]);
    const commit = await mergeTo(path, other, head, "squash");
    await mergeTo(path, main, other, "merge");
    return { commit, base: "other" };
  },
};
const toAnother: Readonly<Record<string, Act>> = {
  "somebody changed where it goes": async (path, head) => ({
    commit: await mergeTo(path, release, head, "merge"),
    base: "release/2.x",
  }),
  "the same, and only what it changed came to the target": async (path, head) => {
    const commit = await mergeTo(path, release, head, "squash");
    await mergeTo(path, main, head, "squash");
    return { commit, base: "release/2.x" };
  },
};

const patience = { timeout: 9_000, interval: 5 };

/** Merges one pull request in each of these ways, and waits for the first cycle to look for all of them. */
async function mergedIn(t: TestContext, ways: Readonly<Record<string, Act>>) {
  const place = await merging(t);
  const { path, open, clock, observedIntegration, ownOf } = place;
  await git(path, ["branch", "release/2.x"]);
  const ones = new Map<string, PullRequestState>();
  const names = new Map<string, string>();
  for (const [index, name] of Object.keys(ways).entries()) {
    const unit = index === 0 ? w1 : unitOf(index);
    names.set(unit, name);
    ones.set(unit, await open(unit, `${index}`));
  }
  // The target moves while the team reviews.
  await commitTo(path, main, "a2", "a2.txt");
  for (const [unit, one] of ones) {
    const { commit, base } = await ways[names.get(unit)!]!(path, `refs/heads/${one.head}`);
    Object.assign(one, { state: "merged", mergeCommit: commit, base });
  }
  await clock.advance(60_000);
  await vi.waitFor(() => {
    for (const unit of ones.keys()) {
      const { readAt, merge } = ownOf(unit);
      expect(readAt).not.toBeNull();
      expect(merge!.soughtAt).toBe(readAt);
    }
  }, patience);
  return {
    ...place,
    /** What Steering was told, after it was told of each one. */
    told: async () => {
      await vi.waitFor(() => {
        for (const unit of ones.keys()) expect(ownOf(unit).merge!.isTold).toBe(true);
      }, patience);
      return observedIntegration.received.map(
        ({ unit, branch }) => `${names.get(unit)}: ${branch ?? "the target"}`,
      );
    },
  };
}

test.for([
  ["straight", straight],
  ["with commits of others", withOthers],
] as const)(
  "with the real `git`, each way to bring it to the target, %s: the commit that GitHub says is there",
  async ([, ways], t) => {
    const { told, expectSound } = await mergedIn(t, ways);
    const each = Object.keys(ways).map((way) => `${way}: the target`);
    expect((await told()).sort()).toEqual(each.sort());
    await expectSound();
  },
);

test("with the real `git`, each way to bring it only to another branch: the second cycle says so", async (t) => {
  const { clock, observedIntegration, told, expectSound } = await mergedIn(t, toAnother);
  expect(observedIntegration.received).toEqual([]);
  await clock.advance(60_000);
  const each = Object.keys(toAnother).map((way) => `${way}: release/2.x`);
  expect((await told()).sort()).toEqual(each.sort());
  await expectSound();
});

test("the Work is canceled, a person merges it, and Steering fails while the Controller falls: it hears of it later, once", async (t) => {
  const place = await merging(t);
  const { path, open, clock, observedIntegration, ownOf, module, restart, logged } = place;
  const one = await open(w1);
  await module().workUnits.end({ unit: w1, endedAt: "2026-12-26T10:00:00.000Z" });
  observedIntegration.failures = 3;
  const commit = await mergeTo(path, main, `refs/heads/${one.head}`, "squash");
  Object.assign(one, { state: "merged", mergeCommit: commit });
  const answer = await module().pullRequestIntegration.read({ units: [w1] });
  expect(answer.units).toEqual([{ unit: w1, integration: { kind: "integrated" } }]);
  await vi.waitFor(() => expect(observedIntegration.failures).toBe(2), patience);

  const again = await restart();
  again.start();
  await vi.waitFor(async () => {
    await clock.advance(1_000);
    expect(ownOf(w1).merge!.isTold).toBe(true);
  }, patience);
  const fact = { unit: w1, pullRequest: one.number, branch: null };
  expect(observedIntegration.received).toEqual([fact]);
  expect((await again.engineeringFailures.list()).failures).toEqual([]);
  const failures = logged.filter((entry) => entry["code"] === "operation-failed");
  expect(failures).toHaveLength(logged.length);
  expect(failures).toHaveLength(3);
});

test("a merge that nobody finds, while the target moves and is written again: the unit keeps nothing of others", async (t) => {
  const place = await merging(t);
  const { path, a1, open, clock, database, directory, folderOf, ownOf, module, run } = place;
  const one = await open(w1);
  changesIn(database, clock).update(w1, (current) => ({
    ...current,
    startCommit: a1,
  }));
  Object.assign(one, { state: "merged", mergeCommit: "d".repeat(40) });
  const names = async () => (await refsOf(folderOf(777))).map((line) => line.split(" ")[0]);
  const before = await names();
  run.mockClear();
  async function moved(content: string) {
    await commitTo(path, main, content, "others.txt");
    const last = ownOf(w1).readAt;
    await clock.advance(60_000);
    await vi.waitFor(
      () => {
        const { readAt, merge } = ownOf(w1);
        expect(readAt).not.toBe(last);
        expect(merge!.soughtAt).toBe(readAt);
      },
      { timeout: 9_000, interval: 5 },
    );
  }
  await moved("of somebody");
  await git(path, ["update-ref", main, a1]);
  await moved("written again");
  expect(await names()).toEqual(before);
  // To list all the history each minute would change nothing.
  expect(run.mock.calls.map(([command]) => programOf(command))).not.toContain("rev-list");
  const exported = await module().changeExport.exportCommits({
    unit: w1,
    into: directory,
  });
  expect(exported).toEqual({ kind: "nothing-kept" });
});

test("a record is damaged, and another one while the target comes: nobody knows of them, and the others are found out", async (t) => {
  const place = await merging(t);
  const { path, open, restart, run, database, damageChange, logged } = place;
  // Only who asks reads them.
  const module = await restart();
  const units = [w1, unitOf(1), unitOf(2), unitOf(3)];
  for (const [index, unit] of units.entries()) {
    const one = await open(unit, `${index}`);
    const commit = await mergeTo(path, main, `refs/heads/${one.head}`, "squash");
    Object.assign(one, { state: "merged", mergeCommit: commit });
  }
  const [damaged, later, published] = units;
  damageChange(damaged!);
  database.transaction((db) =>
    db.run(
      "INSERT INTO publications (id, document, unit, is_open, is_owing) VALUES ('x', 'x', ?, 1, 0)",
      published!,
    ),
  );
  run.mockImplementationOnce(async (command) => {
    database.transaction((db) =>
      db.run("UPDATE pull_requests SET document = 'x' WHERE id = ?", later!),
    );
    return await runGit(command);
  });
  const answer = await module.pullRequestIntegration.read({ units });
  expect(answer.units.map(({ integration }) => integration.kind)).toEqual([
    "inconclusive",
    "inconclusive",
    "inconclusive",
    "integrated",
  ]);
  expect(logged).toMatchObject([{ code: "integration-not-determined", unit: later }]);
});
