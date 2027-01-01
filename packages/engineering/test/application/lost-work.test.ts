import { AsyncLocalStorage } from "node:async_hooks";
import { expect, test } from "vitest";
import { w1 } from "./installation.ts";
import {
  activity,
  begin,
  commits,
  dirty,
  files,
  type Place,
  point,
  type Request,
  threeTimes,
} from "./working.ts";

const silent = () => threeTimes("silent" as const);
const cause = { code: "preservation-failed", text: "um defeito da Factory" };
const none = { commits: [], isDataMissing: false, hasStash: false, nested: files() };

const discard = (place: Place, act = "act-1", episode = "e1") =>
  place.create().discarded({ unit: w1, episode, act });
const read = ({ create }: Place, episode = "e1") => create().read({ unit: w1, episode });
const notice = ({ create }: Place, unit = w1) =>
  create().changed({ owner: { type: "work", unit } });
const end = (place: Place, retained: object | null = null, other: object = {}) =>
  place.create().ended({
    unit: w1,
    run: "r1",
    number: 7,
    at: "2026-12-26T11:00:00.000Z",
    spent: { seconds: 1, costMicroUsd: 1, unknownMessages: 0 },
    retained: retained && { allocation: "a1", episode: null, cause, ...retained },
    ...other,
  });
const lossesIn = ({ changeOf }: Place) => changeOf().occurrences.flatMap(({ losses }) => losses);
/** What the next agent reads, by the code. */
async function told(place: Place) {
  const ready = await place.prepare({ attempt: 2 });
  return ready.kind === "ready" ? ready.recovery.map(({ code }) => code) : ready;
}
/** The commit `c1` was seen, and cannot be saved. */
async function failed(other: object = {}, asked: Partial<Request> = {}) {
  const place = await begin();
  place.leave("c1", other);
  place.local.receiving = "damaged";
  expect(await place.preserve(asked)).toMatchObject({ kind: "not-preserved" });
  return place;
}

test("the team gives up what it was shown: that is the loss, and nobody touches the sandbox again", async () => {
  const place = await failed({ hasStash: true, nested: files("web/") });
  const { s1, local, preserve, preservation, changeOf } = place;
  const shown = await read(place);
  expect(shown).toMatchObject({ kind: "open", atRisk: commits("c1"), dataMissing: true });
  expect(await discard(place)).toEqual({ kind: "recorded" });
  s1.delay = async () => expect.unreachable("it is not of the Factory any more");
  local.receiving = null;
  expect(await preserve({ cessation: 2 })).toEqual({ kind: "loss-recorded" });
  expect(
    await place.create().requestPreservation({ ...activity, sandbox: "S1", call: "i1/1" }),
  ).toMatchObject({ kind: "tool-error" });
  expect(await notice(place)).toEqual({ kind: "noted" });

  const lost = { ...none, commits: commits("c1"), hasStash: true, nested: files("web/") };
  expect(lossesIn(place)).toEqual([
    { ...lost, sandbox: "S1", isDiscarded: true, at: expect.any(String) as string },
  ]);
  expect(changeOf()).toMatchObject({ debts: [], left: [{ isFinal: true }] });
  // Only now may the sandbox end, and once.
  expect(preservation.told).toEqual(["openEpisode S1 e1", "closeEpisode S1 e1", "release S1"]);
  // It is known what there was: nobody says that there may be more.
  expect(await told(place)).toEqual(["stash-lost", "nested-repository", "commits-lost"]);
});

test("the discard is of its episode only, and the answers of the acts stay", async () => {
  const place = await failed({}, { final: false });
  const { leave, local, preserve, preservation } = place;
  local.receiving = null;
  await preserve({ cessation: 2, final: false });
  // The agent went on there, and that is at risk now: nobody gave it up.
  leave("c2");
  local.receiving = "damaged";
  await preserve({ cessation: 3, final: false });
  expect(await discard(place)).toEqual({ kind: "already-closed" });
  expect(await read(place, "e2")).toMatchObject({ kind: "open", atRisk: commits("c2") });
  expect([...preservation.standIn.episodes]).toEqual([["S1", "e2"]]);
  expect([...preservation.standIn.released]).toEqual([]);
  expect(await discard(place, "act-1", "e9")).toEqual({ kind: "unknown-episode" });
  expect(await read(place)).toEqual({ kind: "closed" });
  expect(await place.create().read({ unit: "nobody", episode: "e1" })).toEqual({
    kind: "unknown-episode",
  });
  expect(lossesIn(place)).toEqual([]);
});

test("nobody gives up what the agent goes on doing: it asked, or it got its delivery back", async () => {
  const place = await begin();
  const { leave, local, inspect, s1, preserve, github } = place;
  leave("c1", dirty);
  local.receiving = "damaged";
  await place.answered(
    place.create().requestPreservation({ ...activity, sandbox: "S1", call: "i1/1" }),
  );
  expect(await read(place)).toMatchObject({ kind: "open", discardable: false });
  // It has to correct the files.
  expect(await inspect()).toMatchObject({ kind: "correctable" });
  expect(await read(place)).toMatchObject({ discardable: false });
  s1.troubles.push(...silent());
  await preserve({ final: false });
  expect(await read(place)).toMatchObject({ discardable: true });

  // The question that throws is a question too: the agent stopped.
  await place.answered(
    place.create().requestPreservation({ ...activity, sandbox: "S1", call: "i1/2" }),
  );
  expect(await read(place)).toMatchObject({ discardable: false });
  local.repositories.clear();
  github.isDown = true;
  leave("c1");
  await expect(preserve({ final: false })).rejects.toThrow("did not come from GitHub yet");
  expect(await read(place)).toMatchObject({ discardable: true });
});

test("the delivery that cannot be checked is not in the hands of the agent, nor is the one that is refused", async () => {
  const place = await begin(false);
  const { leave, local, inspect, s1, github } = place;
  const ask = async () => {
    s1.troubles.push(...silent());
    const call = `i1/${s1.seconds.length}`;
    await place.answered(place.create().requestPreservation({ ...activity, sandbox: "S1", call }));
    expect(await read(place)).toMatchObject({ discardable: false });
  };
  await ask();
  s1.troubles.push(...silent());
  expect(await inspect()).toMatchObject({ kind: "not-preserved" });
  expect(await read(place)).toMatchObject({ discardable: true });

  // It only looks at another commit, and nobody says yet whether it made it.
  await ask();
  leave("c1", { branch: "a1" });
  const { repositories } = local;
  const known = repositories.get(777)!;
  repositories.clear();
  github.isDown = true;
  await expect(inspect()).rejects.toThrow("from GitHub yet");
  expect(await read(place)).toMatchObject({ discardable: true });
  repositories.set(777, known);
  github.isDown = false;

  await ask();
  leave("c1", dirty);
  local.receiving = "damaged";
  expect(await inspect()).toMatchObject({ kind: "integrity-lost" });
  expect(await read(place)).toMatchObject({ kind: "open", discardable: true });
});

/** Something that happens while the sandbox gives the commits. */
function meanwhile({ s1 }: Place, act: () => Promise<unknown>) {
  const outside = AsyncLocalStorage.snapshot();
  s1.onTake = () => {
    s1.delay = async () => {
      s1.delay = async () => {};
      await outside(act);
    };
  };
}

test.each(["preserve", "inspect"] as const)(
  "given up while the Factory still tries, in %s: what comes is not lost, and nothing is at risk again",
  async (what) => {
    const place = await failed({}, { final: false });
    const { local, preservation, changeOf } = place;
    local.receiving = null;
    meanwhile(place, async () => {
      expect(await discard(place)).toEqual({ kind: "recorded" });
      expect(lossesIn(place)).toMatchObject([{ commits: commits("c1") }]);
    });
    const answer = await (what === "preserve" ? place.preserve({ cessation: 2 }) : place.inspect());
    expect(answer.kind).toBe(what === "preserve" ? "loss-recorded" : "acceptable");
    expect(lossesIn(place)).toMatchObject([{ ...none, isDiscarded: true }]);
    expect(changeOf()).toMatchObject({ occurrences: [{ points: [point("c1")] }], debts: [] });
    expect(await place.preserve({ cessation: 3 })).toEqual({ kind: "loss-recorded" });
    expect(preservation.told).toEqual(["openEpisode S1 e1", "closeEpisode S1 e1", "release S1"]);
  },
);

test.each(["preserve", "inspect"] as const)(
  "given up while %s fails: only one of the two tips came, and it is not lost",
  async (what) => {
    const place = await begin();
    const { leave, local, s1, changeOf, preservation } = place;
    leave("d1", { branch: "c1" });
    local.receiving = "damaged";
    await place.preserve({ final: false });
    s1.onRead = () => {
      local.repositories.get(777)!.objects.add("d1");
      s1.isBroken = true;
      s1.onRead = () => {};
      const outside = AsyncLocalStorage.snapshot();
      s1.delay = async () => {
        s1.delay = async () => {};
        await outside(() => discard(place));
      };
    };
    const answer = await (what === "preserve" ? place.preserve({ cessation: 2 }) : place.inspect());
    expect(answer).toEqual({ kind: what === "preserve" ? "loss-recorded" : "not-inspectable" });
    expect(lossesIn(place)).toMatchObject([{ ...none, commits: commits("c1") }]);
    expect(changeOf()).toMatchObject({ episodes: [{ isOpen: false }] });
    expect(changeOf().occurrences[0]!.points).toEqual([point("d1")]);
    expect(preservation.told).toEqual(["openEpisode S1 e1", "closeEpisode S1 e1", "release S1"]);
  },
);

test.each(["the agent has to correct it", "it is accepted"] as const)(
  "given up while a delivery is checked, and %s: no agent works there any more",
  async (what) => {
    const place = await failed({}, { final: false });
    const { local, s1, leave, inspect, prepare, changeOf } = place;
    const isAccepted = what === "it is accepted";
    if (!isAccepted) leave("c1", dirty);
    local.receiving = null;
    meanwhile(place, () => discard(place));
    expect((await inspect()).kind).toBe(isAccepted ? "acceptable" : "not-inspectable");
    // What was in no commit was seen, and the agent stopped.
    expect(lossesIn(place)).toMatchObject([{ commits: [], isDataMissing: !isAccepted }]);
    expect(changeOf().occurrences[0]!.points).toEqual([point("c1")]);

    s1.delay = async () => expect.unreachable("it is not of the Factory any more");
    for (const other of [{}, { attempt: 2 }, { position: "1" }])
      expect(await prepare({ ...other, sandbox: "S1" })).toMatchObject({
        kind: "sandbox-unusable",
      });
  },
);

test("given up when nobody could look, while a question sees what there is, and cannot bring it: the loss says it", async () => {
  const place = await begin();
  const { leave, s1, local, preserve } = place;
  leave("c1", { hasStash: true });
  s1.troubles.push(...silent());
  await preserve({ final: false });
  expect(await read(place)).toMatchObject({ atRisk: [], dataMissing: true });
  local.receiving = "damaged";
  meanwhile(place, () => discard(place));
  expect(await preserve({ cessation: 2 })).toEqual({ kind: "loss-recorded" });
  const lost = { ...none, commits: commits("c1"), hasStash: true };
  expect(lossesIn(place)).toMatchObject([{ ...lost, isDiscarded: true }]);
});

test("given up while there is no room for the reference of a commit: a start that has room finds it", async () => {
  const place = await failed({}, { final: false });
  const { local, preserve, create, changeOf } = place;
  meanwhile(place, async () => {
    await discard(place);
    local.repositories.get(777)!.objects.add("c1");
    local.keeping = "full";
  });
  const asked = { cessation: 2, final: false };
  expect(await preserve(asked)).toEqual({ kind: "loss-recorded" });
  await create().findWhatCame();
  expect(place.logged).toHaveLength(1);
  expect(lossesIn(place)).toMatchObject([{ ...none, commits: commits("c1") }]);
  local.keeping = null;
  await create().findWhatCame();
  expect(place.logged).toHaveLength(1);
  expect(lossesIn(place)).toMatchObject([{ ...none, isDiscarded: true }]);
  expect(changeOf()).toMatchObject({ loose: ["c1"], looks: [] });
});

test("given up while a question sees that the Installation does not have what was accepted: there may be more", async () => {
  const place = await begin();
  const { leave, inspect, local, preserve } = place;
  leave("c1");
  await inspect();
  leave("c2");
  local.receiving = "damaged";
  await preserve({ final: false });
  expect(await read(place)).toMatchObject({ atRisk: commits("c2"), dataMissing: false });
  local.repositories.get(777)!.objects.delete("c1");
  meanwhile(place, () => discard(place));
  await preserve({ cessation: 2 });
  expect(lossesIn(place)).toMatchObject([{ commits: commits("c2"), isDataMissing: true }]);
});

test("given up while the last question brings all of it: nothing is told as lost", async () => {
  const place = await begin();
  const { leave, s1, local, preserve } = place;
  leave("c1", dirty);
  s1.rest = "e1";
  local.receiving = "damaged";
  await preserve({ final: false });
  local.receiving = null;
  meanwhile(place, async () => {
    await discard(place);
    expect(lossesIn(place)).toMatchObject([{ commits: commits("c1"), isDataMissing: true }]);
  });
  expect(await preserve({ cessation: 2 })).toEqual({ kind: "loss-recorded" });
  expect(lossesIn(place)).toMatchObject([{ ...none, isDiscarded: true }]);
  expect(await told(place)).toEqual(["restored", "emergency-content"]);
});

test.each([
  ["", {}],
  [", also without any commit there", { head: null, branch: null }],
])(
  "the agent goes on after its delivery%s: nobody saw what it does from then on",
  async (_, state) => {
    const place = await failed({}, { final: false });
    const { leave, inspect, preserve, local, github } = place;
    expect(await read(place)).toMatchObject({ dataMissing: false });
    leave("c1", { isOnBranch: false, ...state });
    expect(await inspect()).toMatchObject({ kind: "correctable" });
    await expect(discard(place)).rejects.toThrow("the agent still works");
    local.repositories.clear();
    github.isDown = true;
    leave("c1");
    await expect(preserve({ cessation: 2 })).rejects.toThrow("from GitHub yet");
    const known = { atRisk: commits("c1"), dataMissing: true, discardable: true };
    expect(await read(place)).toMatchObject(known);
    expect(await discard(place)).toEqual({ kind: "recorded" });
  },
);

test.each(["alive", "verifying"] as const)(
  "a sandbox that is %s is never lost by itself, whatever is at risk in it",
  async (kind) => {
    const place = await failed();
    const before = place.changeOf();
    place.sandboxSituation.situations.set("S1", { kind });
    expect(await notice(place)).toEqual({ kind: "noted" });
    expect(place.changeOf()).toEqual(before);
    expect(await notice(place, "nobody")).toEqual({ kind: "noted" });
  },
);

type Vanished = {
  readonly when: string;
  readonly begin?: (place: Place) => Promise<unknown>;
  /** Before Execution asks, from what is recorded. */
  readonly noted: object | null;
  readonly nothingRan: boolean;
  readonly lost: object | null;
};
test.for<Vanished>([
  {
    when: "an agent worked there",
    noted: { isDataMissing: true },
    nothingRan: false,
    lost: { isDataMissing: true },
  },
  {
    when: "no agent ever did, and only Execution knows it",
    noted: { isDataMissing: true },
    nothingRan: true,
    lost: null,
  },
  {
    when: "the last delivery was accepted",
    begin: async ({ leave, inspect }) => {
      leave("c1");
      await inspect();
    },
    noted: null,
    nothingRan: true,
    lost: null,
  },
  {
    when: "the same, and the agent went back to work: only Execution knows it",
    begin: async ({ leave, inspect }) => {
      leave("c1");
      await inspect();
    },
    noted: null,
    nothingRan: false,
    lost: { isDataMissing: true },
  },
  {
    when: "the last one was not",
    begin: async ({ leave, inspect }) => {
      leave("c1", { hasStash: true });
      await inspect();
    },
    noted: { hasStash: true, isDataMissing: true },
    nothingRan: false,
    lost: { hasStash: true, isDataMissing: true },
  },
  {
    when: "all of the last one came, and it was sent back",
    begin: async ({ leave, inspect }) => {
      leave("e2");
      expect(await inspect()).toMatchObject({ kind: "correctable" });
    },
    noted: { isDataMissing: true },
    nothingRan: false,
    lost: { isDataMissing: true },
  },
  {
    when: "all that the final question saw came before a fall, but the stash",
    begin: async ({ leave, inspect, local, preserve, create }) => {
      leave("c1");
      await inspect();
      leave("d1", { branch: "c2", hasStash: true });
      local.receiving = "damaged";
      await preserve({ nothingRan: true });
      local.receiving = null;
      for (const each of ["d1", "c2"]) local.repositories.get(777)!.objects.add(each);
      await create().findWhatCame();
    },
    noted: { hasStash: true },
    nothingRan: true,
    lost: { hasStash: true },
  },
  {
    when: "a commit was seen after the accepted one, and did not come",
    begin: async ({ leave, inspect, local, preserve }) => {
      leave("c1");
      await inspect();
      leave("c2");
      local.receiving = "damaged";
      await preserve({ nothingRan: true });
    },
    noted: { commits: commits("c2") },
    nothingRan: true,
    lost: { commits: commits("c2") },
  },
  {
    when: "it never said what it had, and that is not forgotten with the episode",
    begin: async ({ s1, preserve }) => {
      s1.troubles.push(...silent());
      await preserve();
    },
    noted: { isDataMissing: true },
    nothingRan: true,
    lost: { isDataMissing: true },
  },
])("the sandbox ended: $when", async ({ begin: act, noted, nothingRan, lost }) => {
  const place = await begin();
  const { cease, preserve, preservation, changeOf } = place;
  await act?.(place);
  cease();
  expect(await notice(place)).toEqual({ kind: "noted" });
  const lossOf = (one: object | null) =>
    one === null ? [] : [{ ...none, ...one, sandbox: "S1", isDiscarded: false }];
  expect(lossesIn(place)).toMatchObject(lossOf(noted));
  expect(changeOf().episodes.filter(({ isOpen }) => isOpen)).toEqual([]);
  const opened = changeOf().episodes.length > 0 ? ["openEpisode S1 e1", "closeEpisode S1 e1"] : [];
  expect(preservation.told).toEqual([...opened, "release S1"]);
  // Once more, it changes nothing.
  const before = changeOf();
  await notice(place);
  expect(changeOf()).toEqual(before);

  const { kind } = await preserve({ nothingRan, cessation: 5 });
  // Nobody ever saves a stash: what else there was is safe.
  const isLost = lost !== null && ("commits" in lost || "isDataMissing" in lost);
  expect(kind === "loss-recorded").toBe(isLost);
  expect(lossesIn(place)).toMatchObject(lossOf(lost));
  expect(changeOf()).toMatchObject({ left: [{ outcome: kind, isFinal: true }], looks: [] });
  expect(preservation.told).toEqual([...opened, "release S1"]);
});

test("Resources does not wait for who still works with the sandbox, and that one says the last word", async () => {
  const place = await failed({}, { final: false });
  const { local, cease, preservation } = place;
  local.receiving = null;
  meanwhile(place, async () => {
    cease();
    expect(await notice(place)).toEqual({ kind: "noted" });
    expect(lossesIn(place)).toMatchObject([{ commits: commits("c1"), isDataMissing: true }]);
  });
  // All that it had came before it ended.
  expect(await place.preserve({ final: false, cessation: 2 })).toEqual({ kind: "preserved" });
  expect(lossesIn(place)).toEqual([]);
  expect(await place.preserve({ cessation: 3 })).toEqual({ kind: "preserved" });
  expect(preservation.told).toEqual(["openEpisode S1 e1", "closeEpisode S1 e1", "release S1"]);
});

test("the same, and it left files that nobody was going to save yet: they went with the sandbox", async () => {
  const place = await begin();
  place.leave("c1", dirty);
  meanwhile(place, async () => {
    place.cease();
    await notice(place);
  });
  expect(await place.preserve({ final: false })).toEqual({ kind: "loss-recorded" });
  expect(lossesIn(place)).toMatchObject([{ commits: [], isDataMissing: true }]);
  expect(place.changeOf().occurrences[0]!.points).toEqual([point("c1")]);
});

test("nobody worked there yet, and the sandbox ended while its code was going: there is nothing to lose", async () => {
  const place = await begin();
  await place.preserve();
  place.writes.last = place.writes.done + 2;
  await expect(place.prepare({ attempt: 2 })).rejects.toThrow("the process fell");
  place.writes.last = Number.POSITIVE_INFINITY;
  expect(place.changeOf().sandboxes).toMatchObject([{}, { sandbox: "S2", kind: "filling" }]);
  place.sandboxSituation.situations.set("S2", { kind: "ceased" });
  expect(await notice(place)).toEqual({ kind: "noted" });
  expect(lossesIn(place)).toEqual([]);
});

test("the work of a run that is over is still at risk, and the sandbox of the next one ends: each has its own loss", async () => {
  const place = await failed();
  const { create, prepare, preserve, local, sandboxes, sandboxSituation } = place;
  await end(place, { episode: "e1" });
  const next = { run: "r2", sandbox: "S2" };
  await create().declare({ ...activity, run: "r2", request: 1 });
  await prepare(next);
  sandboxSituation.situations.set("S2", { kind: "ceased" });
  await notice(place);
  expect(lossesIn(place)).toMatchObject([{ sandbox: "S2", isDataMissing: true }]);
  expect(await read(place)).toMatchObject({ kind: "open", atRisk: commits("c1") });

  // What is saved in another one says nothing of it.
  await prepare({ ...next, attempt: 2, sandbox: "S9" });
  local.receiving = null;
  sandboxes.get("S9")!.checkout!.commit = "c2";
  await preserve({ ...next, attempt: 2, sandbox: "S9" });
  expect(lossesIn(place)).toMatchObject([{ sandbox: "S2", isDataMissing: true }]);
});

test("another answer came while Resources was asked: the notice changes nothing", async () => {
  const place = await begin();
  place.leave("c1");
  place.sandboxSituation.read = async () => {
    if (place.changeOf().left.length === 0) {
      place.sandboxSituation.read = async () => ({ kind: "alive" });
      await place.preserve();
    }
    return { kind: "ceased" };
  };
  await notice(place);
  expect(lossesIn(place)).toEqual([]);
  expect(place.changeOf().left).toMatchObject([{ outcome: "preserved" }]);
});

test("the run is over: what it did stays aside, and a run that never prepared anything changes nothing", async () => {
  const place = await begin();
  const { leave, preserve, changeOf, create } = place;
  leave("c1");
  await preserve();
  const before = changeOf();
  await end(place, {}, { run: "r0" });
  expect(changeOf()).toEqual(before);
  const spent = { seconds: 1, costMicroUsd: 1, unknownMessages: 0 };
  const said = { unit: w1, run: "r1", number: 40, at: "2026-12-26T11:00:00.000Z", spent };
  const concluded = { ...said, end: { outcome: "complete", show: [] } } as const;
  expect(await create().concluded(concluded)).toEqual({ kind: "recorded" });
  const over = { occurrences: [{ isOpen: false }], loose: ["c1"], overRuns: ["r1"], episodes: [] };
  expect(changeOf()).toMatchObject(over);
  // Another run takes it. The end of the first one, once more, does not touch it.
  await place.create().declare({ ...activity, run: "r2", request: 1 });
  await place.prepare({ run: "r2" });
  const next = changeOf();
  await create().concluded(concluded);
  await end(place, {});
  expect(changeOf()).toEqual(next);
});

test("the end comes late, and another run already works: nothing is at risk where it does", async () => {
  const place = await begin();
  await place.preserve();
  await place.create().declare({ ...activity, run: "r2", request: 1 });
  await place.prepare({ run: "r2" });
  await end(place, {});
  expect(place.changeOf()).toMatchObject({
    episodes: [],
    overRuns: ["r1"],
    occurrences: [{ isOpen: false }, { isOpen: true }],
  });
});

test("Execution knows of an episode: nobody opens another one, also if that one is over", async () => {
  const place = await failed({}, { final: false });
  place.local.receiving = null;
  await place.preserve({ final: false });
  await end(place, { episode: "e1" });
  expect(place.changeOf().episodes).toMatchObject([{ id: "e1", isOpen: false }]);
});

test("the version is not work that was left aside", async () => {
  const place = await begin();
  place.leave("c1");
  await place.inspect();
  await end(place);
  expect(place.changeOf()).toMatchObject({ occurrences: [{ isOpen: false }], loose: [] });
});

test.for<{ when: string; begin: (place: Place) => Promise<unknown> | void; atRisk: object }>([
  {
    when: "nobody saw what there is",
    begin: () => {},
    atRisk: { atRisk: [], isDataMissing: true },
  },
  {
    when: "it is known what was seen",
    begin: async ({ leave, local, github, preserve }) => {
      leave("c1", { hasStash: true });
      local.repositories.clear();
      github.isDown = true;
      await expect(preserve()).rejects.toThrow("from GitHub");
    },
    atRisk: { atRisk: commits("c1"), isDataMissing: false, hasStash: true },
  },
])("the work could not be saved, and Execution knows of no episode: $when", async (row) => {
  const place = await begin();
  await row.begin(place);
  await end(place, {});
  const [episode] = place.changeOf().episodes;
  expect(episode).toMatchObject({ ...row.atRisk, cause, isOpen: true, sandbox: "S1" });
  expect(place.preservation.told).toEqual([`openEpisode S1 ${episode!.id}`]);
  expect(await read(place, episode!.id)).toMatchObject({ kind: "open", discardable: true });
  await end(place, {});
  expect(place.changeOf().episodes).toHaveLength(1);

  // The team gives it up, or the sandbox ends: nobody else asks.
  place.cease();
  await notice(place);
  expect(place.changeOf()).toMatchObject({ left: [{ isFinal: true }] });
});

test("there is an episode already, of an agent that asked: only the run is over", async () => {
  const place = await begin();
  place.s1.troubles.push(...silent());
  await place.answered(
    place.create().requestPreservation({ ...activity, sandbox: "S1", call: "i1/1" }),
  );
  await end(place, {});
  expect(place.changeOf().episodes).toMatchObject([
    { id: "e1", cause: { code: "sandbox-silent" }, isActive: false },
  ]);
});

test("every sandbox has an outcome: there is nowhere to open an episode", async () => {
  const place = await begin();
  await place.preserve();
  await end(place, {});
  expect(place.changeOf()).toMatchObject({ overRuns: ["r1"], episodes: [] });
});

/** The first try fails, and the second one falls after the commit is here, and before its record. */
async function fallen() {
  const place = await failed();
  place.local.receiving = null;
  // The look, and then the reference.
  place.writes.last = place.writes.done + 2;
  await expect(place.preserve()).rejects.toThrow("the process fell");
  place.writes.last = Number.POSITIVE_INFINITY;
  expect(place.refs()).toContain(`refs/units/${w1}/c1`);
  expect(place.changeOf().occurrences[0]!.points).toEqual([]);
  return place;
}

test("what came before a fall is found at the start, and then nobody can give it up", async () => {
  const place = await fallen();
  await place.create().findWhatCame();
  expect(await read(place)).toMatchObject({ kind: "open", safePoint: "c1", atRisk: [] });
  await discard(place);
  expect(lossesIn(place)).toMatchObject([none]);
  expect(await told(place)).toEqual(["restored"]);
  expect(place.logged).toEqual([]);
});

test("nor is it lost with the sandbox, and what else was there is still looked for", async () => {
  const place = await begin();
  place.leave("d1", { branch: "c1", ...dirty });
  place.local.receiving = "damaged";
  place.s1.rest = null;
  await place.preserve({ final: false });
  // Only one of the two came before the fall.
  place.local.repositories.get(777)!.objects.add("d1");
  const tips = { head: null, branch: null, commits: commits("x1") };
  const other = { ...place.changeOf().looks[0]!, sandbox: "S2", ...tips };
  place.change({ looks: [...place.changeOf().looks, other] });
  await place.create().findWhatCame();
  const [look, next] = place.changeOf().looks;
  expect(next).toEqual(other);
  expect(look).toMatchObject({ head: null, branch: "c1", commits: commits("c1"), hasFiles: true });
  place.cease();
  await notice(place);
  expect(lossesIn(place)).toMatchObject([{ commits: commits("c1"), isDataMissing: true }]);
  expect(place.changeOf().occurrences[0]!.points).toEqual([point("d1")]);
});

test("what came after the accepted delivery stays aside also when it is found at the start", async () => {
  const place = await begin();
  place.leave("c1");
  await place.inspect();
  place.leave("c2");
  place.local.receiving = "damaged";
  await place.preserve({ nothingRan: true });
  place.local.receiving = null;
  place.local.repositories.get(777)!.objects.add("c2");
  await place.create().findWhatCame();
  expect(place.changeOf()).toMatchObject({
    loose: ["c2"],
    occurrences: [{ points: [point("c1")] }],
  });
});

test("the commit of the Factory has the files and what was in HEAD", async () => {
  const place = await begin();
  place.leave("c1", dirty);
  place.s1.rest = "e1";
  place.local.receiving = "damaged";
  await place.preserve();
  expect(place.changeOf().looks).toMatchObject([{ emergency: "e1", hasFiles: true }]);
  place.local.receiving = null;
  for (const each of ["c1", "e1"]) place.local.repositories.get(777)!.objects.add(each);
  await place.create().findWhatCame();
  const rest = { head: null, emergency: null, hasFiles: false, commits: [] };
  expect(place.changeOf()).toMatchObject({
    looks: [rest],
    occurrences: [{ points: [point("e1", { isEmergency: true })] }],
    episodes: [{ atRisk: [], isDataMissing: false }],
  });
});

test("the start goes on when nobody can say what came, and it is said", async () => {
  const place = await fallen();
  place.local.studying = "commits";
  const before = place.changeOf();
  await place.create().findWhatCame();
  expect(place.logged).toMatchObject([{ unit: w1, sandbox: "S1" }]);
  expect(place.changeOf()).toEqual(before);
  // It is of who comes next, and an accepted delivery leaves nothing to look for.
  place.local.studying = null;
  await place.preserve();
  await place.create().findWhatCame();
  expect(place.logged).toHaveLength(1);
});

test("what came is found also when nobody can say whether an older one is here, and nothing is lost until somebody can", async () => {
  const place = await begin();
  const { leave, inspect, local, preserve, create, changeOf } = place;
  leave("c1");
  await inspect();
  leave("c2");
  local.receiving = "damaged";
  await preserve({ nothingRan: true });
  local.repositories.get(777)!.objects.add("c2");
  local.checking = "failed";
  await create().findWhatCame();
  expect(place.logged).toMatchObject([{ unit: w1, sandbox: "S1" }]);
  // The last delivery was accepted: what came after it stays aside.
  expect(changeOf()).toMatchObject({ loose: ["c2"], episodes: [{ isOpen: true, atRisk: [] }] });
  place.cease();
  await notice(place);
  const asked = { cessation: 2, nothingRan: true };
  await expect(preserve(asked)).rejects.toThrow("nobody knows whether the commit c1 is here");
  local.checking = null;
  expect(await preserve(asked)).toEqual({ kind: "preserved" });
  expect(lossesIn(place)).toEqual([]);
});

test("given up while the commit came, and then a fall: at the next start it stays aside, and is not lost", async () => {
  const place = await failed({}, { final: false });
  const { local, writes } = place;
  local.receiving = null;
  meanwhile(place, async () => {
    await discard(place);
    writes.last = writes.done + 1;
  });
  await expect(place.preserve({ cessation: 2 })).rejects.toThrow("the process fell");
  writes.last = Number.POSITIVE_INFINITY;
  expect(place.refs()).toContain(`refs/units/${w1}/c1`);
  await told(place);
  const { occurrences } = place.changeOf();
  await place.create().findWhatCame();
  expect(lossesIn(place)).toMatchObject([{ ...none, isDiscarded: true }]);
  // The next agent already works from another commit.
  const { points } = occurrences[0]!;
  expect(place.changeOf()).toMatchObject({ loose: ["c1"], occurrences: [{ points }], looks: [] });
});

test("the sandbox ended, and Execution still asks after the start", async () => {
  const place = await fallen();
  place.cease();
  await notice(place);
  expect(lossesIn(place)).toMatchObject([{ commits: commits("c1"), isDataMissing: false }]);
  await place.create().findWhatCame();
  expect(lossesIn(place)).toMatchObject([{ commits: [], isDataMissing: false }]);
  expect(await place.preserve({ cessation: 2 })).toEqual({ kind: "loss-recorded" });
  expect(place.changeOf()).toMatchObject({ occurrences: [{ points: [point("c1")] }], looks: [] });
});

const closing = "closeEpisode S1 e1";
const acts = {
  "the discard": [discard, [closing, "release S1"]],
  "the notice of Resources": [notice, [closing, "release S1"]],
  "the end of the run": [async (place: Place) => await end(place, { episode: "e1" }), []],
} as const;
const falls = [
  ["the discard", 5],
  ["the notice of Resources", 5],
  ["the end of the run", 1],
] as const;
test.each(falls)("%s has as many writes as the falls below", async (what, total) => {
  const place = await failed();
  if (what === "the notice of Resources") place.cease();
  const { done } = place.writes;
  await acts[what][0](place);
  expect(place.writes.done - done).toBe(total);
});
test.each(
  falls.flatMap(([what, total]) => Array.from({ length: total }, (_, k) => [what, k] as const)),
)(
  "a fall in %s, after %i writes: asked again, or paid by the work loop, it is recorded once",
  async (what, last) => {
    const place = await failed();
    const [act, due] = acts[what];
    if (what === "the notice of Resources") place.cease();
    place.writes.last = place.writes.done + last;
    await expect(act(place)).rejects.toThrow("the process fell");
    place.writes.last = Number.POSITIVE_INFINITY;
    // Nothing is told before it is recorded.
    const isRecorded = last > 0;
    expect(lossesIn(place)).toHaveLength(isRecorded ? 1 : 0);
    await place.create().settle();
    expect(new Set(place.preservation.told)).toEqual(
      new Set(["openEpisode S1 e1", ...(isRecorded ? due : [])]),
    );
    await act(place);
    expect([...new Set(place.preservation.told)]).toEqual(["openEpisode S1 e1", ...due]);
    expect(lossesIn(place)).toHaveLength(due.length > 0 ? 1 : 0);
    expect(place.changeOf().debts).toEqual([]);
  },
);
