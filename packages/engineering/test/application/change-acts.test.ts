import { textOf } from "@factory/shared/clock";
import { expect, test } from "vitest";
import { minute, w1 } from "./installation.ts";
import { accepted, done, noEffect } from "./publishing.ts";
import { begin, commits } from "./working.ts";

const command = { id: "1-c1", author: "ana" };
const other = { ...command, id: "1-c2" };
const accept = { kind: "accepted" };
const episode = { unit: w1, episode: "e1" };
const again = { command, ...episode };

type Given = Awaited<ReturnType<typeof begin>>;
type Process = ReturnType<Given["create"]>;
/** What the loop does in one look, for what the team asked. */
const obey = (place: Given, process: Process = place.create()) => place.answered(process.obey());
const episodeOf = ({ changeOf }: Given) => changeOf().episodes[0]!;

/** The run is over, and its last commit, `c1`, is only in S1: nobody else asks for it. */
async function atRisk() {
  const place = await begin();
  place.leave("c1");
  place.local.receiving = "damaged";
  expect(await place.preserve()).toMatchObject({ kind: "not-preserved" });
  await place.create().ended({
    unit: w1,
    run: "r1",
    number: 1,
    at: "2026-12-26T11:00:00.000Z",
    spent: { seconds: 1, costMicroUsd: 1, unknownMessages: 0 },
    retained: null,
  });
  return place;
}

test("the work comes, also while the Installation stops, and the sandbox may end", async () => {
  const place = await atRisk();
  place.local.receiving = null;
  place.operatingCondition.isStopping = true;
  expect(await place.create().preserveAgain(again)).toEqual(accept);
  expect(place.woken).toEqual(["episode/e1"]);
  await obey(place);
  expect(place.changeOf()).toMatchObject({
    episodes: [{ isOpen: false }],
    loose: ["c1"],
    left: [{ sandbox: "S1", outcome: "preserved", isFinal: true }],
  });
  expect(place.refs()).toContain(`refs/units/${w1}/c1`);
  expect(place.preservation.told).toEqual([
    "openEpisode S1 e1",
    "closeEpisode S1 e1",
    "release S1",
  ]);
});

test("it fails again: the time of the try changes, the work is still at risk, and only another command tries once more", async () => {
  const place = await atRisk();
  const before = episodeOf(place).lastTriedAt;
  await place.create().preserveAgain(again);
  await obey(place);
  const after = episodeOf(place);
  expect(after).toMatchObject({ isOpen: true, askedBy: null });
  expect(after.lastTriedAt > before).toBe(true);

  // The same command again is not another try.
  expect(await place.create().preserveAgain(again)).toEqual(accept);
  expect(await obey(place)).toEqual([]);
  place.local.receiving = null;
  await place.create().preserveAgain({ ...again, command: other });
  await obey(place);
  expect(episodeOf(place).isOpen).toBe(false);
});

test("another command comes in the middle of a try that fails: it has a try of its own", async () => {
  const place = await atRisk();
  const process = place.create();
  await process.preserveAgain(again);
  let asked: unknown;
  place.s1.onRead = () => {
    asked ??= process.preserveAgain({ ...again, command: other });
  };
  await obey(place, process);
  expect(await asked).toEqual(accept);
  expect(episodeOf(place)).toMatchObject({ isOpen: true, askedBy: "1-c2" });
  place.local.receiving = null;
  await obey(place, process);
  expect(episodeOf(place).isOpen).toBe(false);
});

test("the sandbox ended before the try: what was seen there is lost, and it is said", async () => {
  const place = await atRisk();
  await place.create().preserveAgain(again);
  place.cease();
  await obey(place);
  expect(place.changeOf()).toMatchObject({
    episodes: [{ isOpen: false }],
    occurrences: [{ losses: [{ commits: commits("c1"), isDiscarded: false }] }],
  });
});

test("the sandbox ended, and all that was seen there came by itself: nobody can say that there was nothing else", async () => {
  const place = await atRisk();
  place.local.repositories.get(777)!.objects.add("c1");
  await place.create().preserveAgain(again);
  place.cease();
  await obey(place);
  expect(place.refs()).toContain(`refs/units/${w1}/c1`);
  expect(place.changeOf().occurrences).toMatchObject([
    { losses: [{ commits: [], isDataMissing: true }] },
  ]);
});

test("the team gives it up before the try: nobody looks for it any more", async () => {
  const place = await atRisk();
  await place.create().preserveAgain(again);
  await place.create().discarded({ unit: w1, episode: "e1", act: "act-1" });
  expect(await obey(place)).toEqual([]);
});

test("the run goes on: only Execution may ask", async () => {
  const place = await begin();
  place.leave("c1");
  place.local.receiving = "damaged";
  await place.preserve({ final: false });
  place.change({ overRuns: ["r0"] });
  expect(await place.create().preserveAgain(again)).toEqual({ kind: "run-still-open" });
  expect(await obey(place)).toEqual([]);
});

/** `act`: from the command to the end of what it asks. After each write the process falls, and the team repeats the command. */
async function falling<Place extends Pick<Given, "writes">>(
  begins: () => Promise<Place>,
  act: (place: Place) => Promise<unknown>,
  judge: (place: Place) => unknown,
) {
  const whole = await begins();
  const from = whole.writes.done;
  await act(whole);
  await judge(whole);
  const count = whole.writes.done - from;
  expect(count).toBeGreaterThan(1);
  for (let last = 0; last < count; last += 1) {
    const place = await begins();
    place.writes.last = place.writes.done + last;
    await expect(act(place)).rejects.toThrow("the process fell");
    place.writes.last = Number.POSITIVE_INFINITY;
    await act(place);
    await judge(place);
  }
}

test("a fall after each write, and the same command again: the work is here once, and then the sandbox may end", async () => {
  await falling(
    async () => {
      const place = await atRisk();
      place.local.receiving = null;
      return place;
    },
    async (place) => {
      const process = place.create();
      await process.findWhatCame();
      expect(await process.preserveAgain(again)).toEqual(accept);
      await obey(place, process);
      await process.settle();
    },
    (place) => {
      const { loose, occurrences, episodes, debts } = place.changeOf();
      const points = occurrences.flatMap((each) => each.points);
      expect([loose, points, debts]).toEqual([["c1"], [], []]);
      expect(episodes).toMatchObject([{ isOpen: false }]);
      expect(place.refs()).toContain(`refs/units/${w1}/c1`);
      expect(place.preservation.standIn.released.has("S1")).toBe(true);
    },
  );
});

/** What the loop does, until nothing is left, for publications, comments and what the team asked. */
type Published = Awaited<ReturnType<typeof accepted>>;
async function finish(place: Published, process: ReturnType<Published["create"]> = place.create()) {
  for (let looks = 0; looks < 60; looks += 1) {
    const waits = [
      ...(await process.send()),
      ...(await process.comment()),
      ...(await process.obey()),
    ];
    if (waits.length === 0) return;
    await place.clock.advance(30 * minute);
  }
  throw new Error("it never ends");
}
const effectsOf = async ({ create }: Given) => {
  const now = await create().changeSituation.read({ unit: w1 });
  if (now.kind !== "known") throw new Error(now.kind);
  return now.effects;
};

const branchEffect = `${w1}/r1/1/branch`;
const pullRequestEffect = `${w1}/r1/1/pull-request`;
const ask = { command, unit: w1 };

/** GitHub was out until the calendar was over. `fates`: of what left. */
async function unresolved(...fates: ("answered" | "vanished" | "lost")[]) {
  const place = await accepted();
  place.github.fates.push(...fates);
  await place.ask();
  for (const _ of fates) await place.create().send();
  place.github.isDown = true;
  // All the steps go by at once, and count as one.
  await place.clock.advance(13 * 60 * minute);
  await place.create().send();
  expect(await place.answer()).toMatchObject({ kind: "unresolved" });
  place.github.isDown = false;
  return place;
}

test.each([
  [branchEffect, ["vanished"], noEffect, [1, 0]],
  [pullRequestEffect, ["answered", "vanished"], noEffect, [1, 1]],
  [pullRequestEffect, ["answered", "lost"], done, [1, 1]],
] as const)("one reading of %s, and nothing leaves (%s)", async (effect, fates, answer, left) => {
  const place = await unresolved(...fates);
  const [before] = await effectsOf(place);
  expect(before).toMatchObject({ effect, nextAt: null });
  const { steps } = [...place.publications.values()].map(
    (one) => one.pullRequest ?? one.branch,
  )[0]!;

  // It fails: the team knows that it ended, and the effect is still there.
  place.github.isDown = true;
  await place.clock.advance(1000);
  expect(await place.create().checkAgain({ ...ask, effect })).toEqual(accept);
  expect(place.woken.at(-1)).toBe(`publication/${w1}/r1/1`);
  await place.create().send();
  const [after] = await effectsOf(place);
  expect(after).toMatchObject({ effect, nextAt: null });
  expect(after!.lastCheckedAt! > before!.lastCheckedAt!).toBe(true);
  place.github.isDown = false;
  expect(await place.create().send()).toEqual([]);

  await place.create().checkAgain({ ...ask, command: other, effect });
  await place.create().send();
  expect(await place.answer()).toEqual(answer);
  expect(
    [...place.publications.values()].map((one) => (one.pullRequest ?? one.branch).steps),
  ).toEqual([steps]);
  expect([place.sent.length, place.opened.length]).toEqual(left);
});

const commentsIn = (place: Published) => place.app.pullRequests.flatMap((one) => one.comments);
/** GitHub did not take the comment of the pull request. */
async function refused() {
  const place = await accepted();
  await place.ask();
  await place.create().send();
  await place.create().send();
  place.github.fates.push("refused");
  await finish(place);
  expect(await effectsOf(place)).toMatchObject([{ effect: `${w1}/comment`, nextAt: null }]);
  expect(commentsIn(place)).toEqual([]);
  return place;
}

test("a comment that GitHub refuses again is never taken for written, and neither is one that nobody could look for", async () => {
  const place = await refused();
  const [before] = await effectsOf(place);
  const asked = { ...ask, effect: `${w1}/comment` };
  await place.clock.advance(1000);
  place.github.isDown = true;
  await place.create().checkAgain(asked);
  const { effect, lastCheckedAt } = before!;
  expect(await effectsOf(place)).toMatchObject([{ effect, lastCheckedAt }]);
  // Before the look, it may be asked for again.
  expect(await place.create().checkAgain({ ...asked, command: other })).toEqual(accept);
  await place.create().comment();
  const [unread] = await effectsOf(place);
  expect(unread!.lastCheckedAt! > lastCheckedAt!).toBe(true);

  place.github.isDown = false;
  place.github.fates.push("refused");
  await finish(place);
  const [after] = await effectsOf(place);
  expect(after).toMatchObject({ effect, nextAt: null });
  expect(after!.lastCheckedAt! > unread!.lastCheckedAt!).toBe(true);
  expect(commentsIn(place)).toEqual([]);
});

test("who asks many times in a row, while GitHub still does not show the comment, does not bring a second one", async () => {
  const place = await accepted();
  await place.ask();
  await place.create().send();
  await place.create().send();
  place.github.fates.push("lost");
  place.github.areCommentsLate = true;
  await place.create().comment();
  for (const id of ["1-c1", "1-c2", "1-c3"]) {
    await place.clock.advance(1000);
    const asked = { command: { ...command, id }, unit: w1, effect: `${w1}/comment` };
    expect(await place.create().checkAgain(asked)).toEqual(accept);
    await place.create().comment();
  }
  place.github.areCommentsLate = false;
  await finish(place);
  expect(commentsIn(place)).toHaveLength(1);
  expect(await effectsOf(place)).toEqual([]);
});

test("a comment that GitHub refused is written, and then there is nothing to ask for", async () => {
  const place = await refused();
  const asked = { ...ask, effect: `${w1}/comment` };
  expect(await place.create().checkAgain(asked)).toEqual(accept);
  expect(place.woken.at(-1)).toBe(`comment/${w1}`);
  await finish(place);
  expect(commentsIn(place)).toHaveLength(1);
  expect(await effectsOf(place)).toEqual([]);
  const settled = { kind: "already-settled" };
  expect(await place.create().checkAgain({ ...asked, command: other })).toEqual(settled);
});

test.each([
  ["a unit that nobody registered", { unit: "none", effect: "none/comment" }],
  ["a comment that was never written", { effect: `${w1}/comment` }],
  ["a pull request that was never due", { effect: pullRequestEffect }],
  ["a merge that nobody did", { effect: `${w1}/integration` }],
  ["something else", { effect: `${w1}/r1/1/tag` }],
])("%s is not known", async (_, what) => {
  const place = await accepted();
  await place.ask();
  const unknown = { kind: "unknown-effect" };
  expect(await place.create().checkAgain({ ...ask, ...what })).toEqual(unknown);
});

/** Somebody merged the pull request, and GitHub does not say which commit it is. */
async function merged() {
  const place = await accepted();
  await place.ask();
  await finish(place);
  Object.assign(place.app.pullRequests[0]!, { state: "merged" });
  await place.create().observe();
  const effect = `${w1}/integration`;
  const lastCheckedAt = async () => (await effectsOf(place))[0]!.lastCheckedAt;
  expect(await effectsOf(place)).toMatchObject([{ effect }]);
  return { place, effect, lastCheckedAt };
}

test("a branch that arrived is settled, whatever becomes of its pull request", async () => {
  const place = await unresolved("answered", "lost");
  const settled = { kind: "already-settled" };
  expect(await place.create().checkAgain({ ...ask, effect: branchEffect })).toEqual(settled);
});

test("the integration is read again, also in a unit that ended, and a reading that fails is over too", async () => {
  const { place, effect, lastCheckedAt } = await merged();
  place.change({ endedAt: textOf(place.clock.now()) });
  place.github.isDown = true;
  await place.clock.advance(1000);
  const later = textOf(place.clock.now());
  expect(await lastCheckedAt()).not.toBe(later);
  expect(await place.create().checkAgain({ ...ask, effect })).toEqual(accept);
  expect(place.woken.at(-1)).toBe(`integration/${w1}`);
  await place.create().obey();
  expect(await lastCheckedAt()).toBe(later);
  expect(await place.create().obey()).toEqual([]);

  place.github.isDown = false;
  await place.clock.advance(minute);
  await place.create().observe();
  // The one of the cycle is the last one now.
  expect(await lastCheckedAt()).toBe(textOf(place.clock.now()));
  place.operatingCondition.isStopping = true;
  await place.create().checkAgain({ ...ask, command: other, effect });
  expect(await place.create().obey()).toEqual([{ waitSeconds: 60 }]);
  place.operatingCondition.isStopping = false;
  // GitHub says now which commit it is.
  await place.clock.advance(1000);
  Object.assign(place.app.pullRequests[0]!, { mergeCommit: "c1" });
  place.app.branches["main"] = "c1";
  await place.create().obey();
  expect(await effectsOf(place)).toEqual([]);
  const third = { ...command, id: "1-c3" };
  const settled = { kind: "already-settled" };
  expect(await place.create().checkAgain({ ...ask, command: third, effect })).toEqual(settled);
});

test("a stop cuts the reading: the next start reads again", async () => {
  const { place, effect } = await merged();
  const process = place.create();
  await process.checkAgain({ ...ask, effect });
  place.github.onTheWay = () => process.stop();
  await process.obey();
  place.github.onTheWay = undefined;
  expect(await place.create().obey()).toHaveLength(1);
  expect(await place.create().obey()).toEqual([]);
});

test.each([
  ["a branch", branchEffect, () => unresolved("lost")],
  ["a pull request", pullRequestEffect, () => unresolved("answered", "lost")],
  ["a comment", `${w1}/comment`, refused],
  ["an integration", `${w1}/integration`, async () => (await merged()).place],
] as const)(
  "a fall after each write, and the same command again: %s is there, and nothing is there twice",
  async (_, effect, begins) => {
    await falling<Published>(
      begins,
      async (place) => {
        const process = place.create();
        expect(await process.checkAgain({ ...ask, effect })).toEqual(accept);
        await finish(place, process);
      },
      async (place) => {
        expect(place.sent).toHaveLength(1);
        const opened = place.app.pullRequests.length;
        // After the branch, a fall may keep the pull request from leaving: the next attempt opens it.
        expect(opened).toBe(effect === branchEffect ? Math.min(opened, 1) : 1);
        expect(commentsIn(place)).toHaveLength(opened);
      },
    );
  },
);
