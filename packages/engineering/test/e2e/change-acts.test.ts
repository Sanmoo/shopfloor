import { cp, rm } from "node:fs/promises";
import { join } from "node:path";
import { systemClock, textOf } from "@factory/shared/clock";
import { afterAll, assert, type TestContext, vi } from "vitest";
import { changeActsContractTests, changeActsStandIn } from "../../api-test/change-acts.ts";
import {
  changesIn,
  commentsIn,
  publicationsIn,
  pullRequestsIn,
} from "../../src/adapters/records.ts";
import { noComment } from "../../src/domain/comment.ts";
import { settled } from "../../src/domain/episode.ts";
import { type Merge, newMerge } from "../../src/domain/merge.ts";
import { attempted, looked, newPublication } from "../../src/domain/publication.ts";
import { addPullRequest } from "../doubles/github.ts";
import { w1 } from "./engineering.ts";
import { branch, working } from "./working.ts";

changeActsContractTests("stand-in", async () => {
  const acts = changeActsStandIn();
  const { episodes, effects, asked } = acts;
  const episode = { unit: "u1", state: "open" } as const;
  episodes.set("e1", episode);
  let isStopped = false;
  let isRepaired = false;
  let now = 1000;
  let sent = 0;
  /** What the loop does with what was asked for, and when it did. */
  const tried = new Map([["e1", "1000"]]);
  let isMerged = false;
  let readings = 3;
  const pending = (effect: string) => {
    effects.set(effect, { unit: "u1", state: "pending" });
    tried.set(effect, "1000");
    return effect;
  };
  const write = () => {
    sent += 1;
    effects.set("u1/comment", { unit: "u1", state: "settled" });
  };
  const settle = async () => {
    if (isStopped) return;
    for (const what of asked.splice(0)) {
      tried.set(what, String((now += 1)));
      if (what === "e1" && isRepaired) episodes.set(what, { ...episode, state: "closed" });
      else if (what === "u1/comment") readings -= 1;
      else if (what !== "e1" && !isMerged) effects.set(what, { unit: "u1", state: "settled" });
    }
  };
  return {
    async open(mode) {
      isStopped = mode === "cli";
      return acts;
    },
    unit: "u1",
    episode: "e1",
    goOn: async () => void episodes.set("e1", { ...episode, state: "run-still-open" }),
    close: async () => void episodes.set("e1", { ...episode, state: "closed" }),
    repair: async () => void (isRepaired = true),
    lastTriedAt: async () => (episodes.get("e1")!.state === "closed" ? null : tried.get("e1")!),
    lose: async () => pending("u1/r1/1/pull-request"),
    refuse: async () => pending("u1/comment"),
    async merge() {
      isMerged = true;
      return pending("u1/integration");
    },
    lastCheckedAt: async (effect) =>
      effects.get(effect)!.state === "settled" ? null : tried.get(effect)!,
    sent: () => sent,
    settle,
    async later() {
      await settle();
      if (readings < 3) write();
    },
    restore: () => void (acts.epoch += 1),
  };
});

/** The work of S1 is at risk, with the real `git`. The cases share it, because it is slow: each one begins with these records and this repository. */
let shared: Awaited<ReturnType<typeof atRiskOnce>> | undefined;
const cleanings: (() => unknown)[] = [];
async function atRiskOnce() {
  const t = { onTestFinished: (clean: () => unknown) => void cleanings.unshift(clean) };
  const world = await working(t as unknown as TestContext);
  const { sandboxOperation, database, clock, directory, folderOf } = world;
  const take = sandboxOperation.takeFile.bind(sandboxOperation);
  await world.commit("c1");
  await world.module().runEndings.ended({
    unit: w1,
    run: "r1",
    number: 1,
    at: textOf(clock.now()),
    spent: { seconds: 1, costMicroUsd: 1, unknownMessages: 0 },
    retained: {
      allocation: "a1",
      episode: null,
      cause: { code: "sandbox-silent", text: "o ambiente não responde" },
    },
  });
  const change = changesIn(database, clock).find(w1)!;
  const kept = join(directory, "kept.git");
  await cp(folderOf(777), kept, { recursive: true });
  return { ...world, take, change, kept, episode: change.episodes[0]!.id };
}
afterAll(async () => {
  for (const clean of cleanings) await clean();
});

const activity = { unit: w1, run: "r1", position: "1" };
const url = "https://github.com/acme/shop/pull/1";
changeActsContractTests("real", async () => {
  // Inside a case: the sandbox of the agent goes away with it. Only the first one needs it, and for the others it does not answer.
  const place = (shared ??= await atRiskOnce());
  const { database, clock, provider, state, sandboxOperation, answered, change, episode } = place;
  const [shop] = state.repositories;
  await place.restart();
  await rm(place.folderOf(777), { recursive: true });
  await cp(place.kept, place.folderOf(777), { recursive: true });
  database.transaction((db) => {
    for (const table of ["publications", "pull_requests", "comments", "receipts", "failures"])
      db.run(`DELETE FROM ${table}`);
  });
  const changes = changesIn(database, clock);
  changes.update(w1, () => change);
  shop!.pullRequests.length = 0;
  sandboxOperation.takeFile = async () => ({ kind: "missing" });
  // No cycle reads what only the team asks for.
  place.pollingCadence.values = null;

  let isStopped = true;
  const situation = async () => {
    const now = await place.module().changeSituation.read({ unit: w1 });
    assert(now.kind === "known");
    return now;
  };
  /** The pull request #1 is there, the unit has it, and the Factory does not write in it any more. */
  const open = (code: "comment-refused" | "comment-no-answer", merge: Merge | null = null) => {
    const shown = merge ? "merged" : "open";
    const { number, node } = addPullRequest(shop!, { head: branch, state: shown });
    const linked = { number, node, url, state: shown, readAt: null, merge } as const;
    pullRequestsIn(database, clock).save(w1, { tip: null, linked });
    const at = textOf(clock.now());
    const sending = code === "comment-refused" ? null : { at, body: "x", absences: 0 };
    const blocked = { at, code };
    commentsIn(database, clock).save(w1, { ...noComment, id: "k3v9x2m7q1ab", sending, blocked });
  };
  const isTrying = () => changes.find(w1)!.episodes.some((each) => each.isOpen && each.askedBy);
  /** Nobody asks for anything more, as the records say. */
  const isQuiet = () =>
    !isTrying() &&
    database.read.all(
      `SELECT 1 FROM publications WHERE is_open = 1 OR is_owing = 1
       UNION ALL SELECT 1 FROM comments WHERE document ->> 'isToCheck'
       UNION ALL SELECT 1 FROM pull_requests WHERE document ->> '$.linked.merge.isToCheck'`,
    ).length === 0;
  const until = async (isOver: () => boolean | Promise<boolean>) => {
    while (!(await isOver())) await systemClock.sleep(2);
  };
  const settle = async () => {
    if (isStopped) return;
    // Only a try waits between its steps. The clock stays for the others, so that nothing else is due.
    await (isTrying() ? answered(until(isQuiet)) : until(isQuiet));
    assert.deepEqual((await place.module().engineeringFailures.list()).failures, []);
  };
  const sent = () =>
    provider.calls.filter(({ request }) => /^(POST|PATCH) \/repos\//.test(request)).length;
  return {
    async open(mode) {
      const module = await place.restart();
      // What happens from here on has another time.
      await clock.advance(1000);
      isStopped = mode === "cli";
      if (!isStopped) module.start();
      return module.changeActs;
    },
    unit: w1,
    episode,
    goOn: async () => changes.update(w1, () => ({ ...change, overRuns: [] })),
    close: async () => changes.update(w1, () => settled(change, "S1")),
    repair: async () => void (sandboxOperation.takeFile = place.take),
    lastTriedAt: async () => (await situation()).episodes[0]?.lastTriedAt ?? null,
    async lose() {
      const now = clock.now();
      const at = textOf(now.subtract({ hours: 13 }));
      const asked = { attempt: 1, request: 1, version: "c1", title: "", body: "", show: [] };
      const made = looked(newPublication(activity, asked, at), 0, { kind: "confirmed" }, at);
      let lost = looked(attempted(made, at, null), 0, { kind: "uncertain" }, at);
      for (let place_ = 1; place_ <= 30; place_ += 1)
        lost = looked(lost, place_, { kind: "unread" }, at);
      publicationsIn(database, clock).create({ ...lost, untold: [] });
      return `${w1}/r1/1/pull-request`;
    },
    async refuse(why) {
      open(why);
      return `${w1}/comment`;
    },
    async merge() {
      open("comment-refused", newMerge(textOf(clock.now())));
      return `${w1}/integration`;
    },
    lastCheckedAt: async (effect) => {
      const now = (await situation()).effects.find((each) => each.effect === effect);
      return now ? String(now.lastCheckedAt) : null;
    },
    sent,
    settle,
    later: async () => await answered(until(async () => (await situation()).effects.length === 0)),
    // Undone after the case, unlike what the stand-in does.
    restore: () =>
      void vi.spyOn(place.epoch, "current").mockResolvedValue({ kind: "known", epoch: 2 }),
  };
});
