import { expect, test } from "vitest";
import { w2 } from "./installation.ts";
import { begin, commits, dirty, files, point, threeTimes } from "./working.ts";

const silent = threeTimes("silent" as const);

/** An accepted delivery, then a commit of something that was left running, and it does not come. */
async function seenAndNotBrought() {
  const place = await begin();
  place.leave("c1");
  await place.inspect();
  place.leave("c2");
  place.local.receiving = "damaged";
  expect(await place.preserve({ nothingRan: true })).toMatchObject({ kind: "not-preserved" });
  expect(place.preservation.standIn.released.size).toBe(0);
  return place;
}

test("a commit that was seen and did not come is at risk also when the sandbox does not answer any more", async () => {
  const { s1, preserve, changeOf, preservation } = await seenAndNotBrought();
  s1.troubles.push(...silent);
  const risk = { episode: "e1", atRisk: [{ text: "`c2` `make c2`" }], dataMissing: false };
  expect(await preserve({ nothingRan: true })).toMatchObject({ kind: "not-preserved", risk });
  expect(changeOf().left).toEqual([]);
  expect(preservation.told).toEqual(["openEpisode S1 e1"]);
});

test("a commit that was seen and did not come is lost when the sandbox is gone, and only it", async () => {
  const { preserve, changeOf, cease, preservation } = await seenAndNotBrought();
  const nothingRan = true;
  cease();
  expect(await preserve({ nothingRan })).toEqual({ kind: "loss-recorded" });
  const loss = { commits: commits("c2"), isDataMissing: false };
  expect(changeOf()).toMatchObject({
    occurrences: [{ points: [point("c1")], losses: [loss] }],
    loose: [],
    episodes: [{ isOpen: false }],
    looks: [],
  });
  expect(preservation.told).toEqual(["openEpisode S1 e1", "closeEpisode S1 e1", "release S1"]);
});

test.each(["the repository of the unit is gone", "it came back from GitHub for another unit"])(
  "%s: what was accepted is not safe, whatever the record says",
  async (what) => {
    const { leave, inspect, local, s1, preserve, cease, changeOf, preservation } = await begin();
    leave("c1");
    await inspect();
    const { objects } = local.repositories.get(777)!;
    objects.delete("c1");
    local.repositories.clear();
    if (what.startsWith("it")) local.repositories.set(777, { objects, refs: new Map() });
    const nothingRan = true;
    s1.isBroken = true;
    const risk = { cause: { code: "sandbox-silent" }, atRisk: [], dataMissing: true };
    expect(await preserve({ nothingRan })).toMatchObject({ kind: "not-preserved", risk });
    expect(preservation.standIn.released.size).toBe(0);
    cease();
    expect(await preserve({ nothingRan })).toEqual({ kind: "loss-recorded" });
    expect(changeOf().occurrences).toMatchObject([{ losses: [{ isDataMissing: true }] }]);
  },
);

test("the commits are here, and there is no room for their reference: it is said, and nothing is lost", async () => {
  const { leave, local, preserve, inspect, cease, changeOf, sandboxSituation } = await begin();
  leave("c1");
  local.repositories.get(777)!.objects.add("c1");
  local.keeping = "full";
  const risk = { cause: { code: "installation-full" }, atRisk: [{ code: "commit" }] };
  expect(await inspect()).toMatchObject({ kind: "not-preserved", risk });
  expect(await preserve()).toMatchObject({ kind: "not-preserved", risk });
  const verify = sandboxSituation.verify.bind(sandboxSituation);
  sandboxSituation.verify = async () => ({ kind: "ceased" });
  await expect(preserve()).rejects.toThrow("nobody knows whether the commit c1 is here");
  sandboxSituation.verify = verify;
  cease();
  await expect(preserve()).rejects.toThrow("nobody knows whether the commit c1 is here");
  local.keeping = null;
  await preserve();
  expect(changeOf().occurrences).toMatchObject([{ points: [point("c1")] }]);
});

test("nobody knows whether what was accepted is still here: it is at risk, and never lost", async () => {
  const { leave, inspect, local, s1, preserve, cease, changeOf } = await begin();
  leave("c1");
  await inspect();
  local.checking = "failed";
  s1.isBroken = true;
  const nothingRan = true;
  expect(await preserve({ nothingRan })).toMatchObject({ kind: "not-preserved" });
  cease();
  await expect(preserve({ nothingRan })).rejects.toThrow("nobody knows whether the commit c1");
  expect(changeOf().left).toEqual([]);
});

test.each([
  ["both tips", {}, "c1"],
  ["the branch", { head: "d1" }, "c1"],
  ["HEAD", { branch: "d1" }, "c1"],
])(
  "what came before a fall is saved, although the agent went on, and %s did not come",
  async (_, left, behind) => {
    const { leave, local, preserve, cease, changeOf } = await begin();
    leave("c2", left);
    local.receiving = "damaged";
    await preserve();
    for (const each of ["c1", "d1"]) local.repositories.get(777)!.objects.add(each);
    cease();
    expect(await preserve()).toEqual({ kind: "loss-recorded" });
    const change = changeOf();
    const saved = [...change.loose, ...change.occurrences[0]!.points.map(({ commit }) => commit)];
    expect(saved).toContain(behind);
    expect(change.occurrences).toMatchObject([
      { losses: [{ commits: commits("c2"), isDataMissing: false }] },
    ]);
  },
);

test("what the agent wrote in a commit is only code in what the Factory says, and may be nothing", async () => {
  const { leave, local, preserve } = await begin();
  const only = (subject: string) => ({
    onlyThere: { commits: [{ commit: "c1", subject }], isCut: false },
  });
  local.receiving = "damaged";
  leave("c1", only("@maria `veja` [aqui](https://x.invalid)"));
  const text = "`c1` `@maria veja [aqui](https://x.invalid)`";
  expect(await preserve()).toMatchObject({ risk: { atRisk: [{ text }] } });
  leave("c1", only("``"));
  expect(await preserve()).toMatchObject({ risk: { atRisk: [{ text: "`c1`" }] } });
});

test("the files that were seen are not forgotten either, nor is an open episode", async () => {
  const { leave, s1, preserve, change, changeOf } = await begin();
  leave("a1", dirty);
  await preserve({ final: false });
  s1.troubles.push(...silent);
  expect(await preserve({ nothingRan: true })).toMatchObject({ kind: "not-preserved" });
  change({ looks: [] });
  s1.troubles.push(...silent);
  expect(await preserve({ nothingRan: true })).toMatchObject({ kind: "not-preserved" });
  expect(changeOf().episodes).toHaveLength(1);
});

test("nor are the commits that nobody could list", async () => {
  const { leave, s1, preserve, writes } = await begin();
  leave("c1", { onlyThere: { commits: [], isCut: true } });
  const nothingRan = true;
  // It falls after it looked, and before anything came.
  writes.last = writes.done + 1;
  await expect(preserve({ nothingRan })).rejects.toThrow("the process fell");
  writes.last = Number.POSITIVE_INFINITY;
  s1.isBroken = true;
  expect(await preserve({ nothingRan })).toMatchObject({ risk: { atRisk: [], dataMissing: true } });
});

test.each([{ hasStash: true }, { nested: files("web/") }])(
  "what a delivery left there is not forgotten, nor is it all, because the agent went on after it: %o",
  async (left) => {
    const { leave, inspect, s1, preserve, cease, changeOf } = await begin();
    leave("c1", left);
    await inspect();
    leave("c2");
    s1.isBroken = true;
    expect(await preserve()).toMatchObject({ risk: { atRisk: [], dataMissing: true } });
    cease();
    expect(await preserve()).toEqual({ kind: "loss-recorded" });
    const losses = [{ commits: [], isDataMissing: true, ...left }];
    expect(changeOf().occurrences).toMatchObject([{ points: [point("c1")], losses }]);
  },
);

test("what wrote there without an agent, and came before a fall, stays aside", async () => {
  const { leave, inspect, local, preserve, cease, changeOf } = await begin();
  leave("c1");
  await inspect();
  leave("c2");
  local.receiving = "damaged";
  await preserve({ nothingRan: true });
  local.repositories.get(777)!.objects.add("c2");
  cease();
  expect(await preserve({ nothingRan: true })).toEqual({ kind: "preserved" });
  expect(changeOf()).toMatchObject({ loose: ["c2"], occurrences: [{ points: [point("c1")] }] });
});

test("the files of an agent that is out of the branch take its commits with them", async () => {
  const { leave, s1, preserve, changeOf } = await begin();
  leave("c1", { ...dirty, branch: "a1", isOnBranch: false });
  s1.rest = "e1";
  expect(await preserve()).toEqual({ kind: "preserved" });
  const points = [point("e1", { isEmergency: true })];
  expect(changeOf().occurrences).toMatchObject([{ points, losses: [] }]);
});

test("a stash is only lost with the sandbox", async () => {
  const { leave, s1, local, preserve, changeOf, preservation } = await begin();
  leave("c1", { hasStash: true });
  // Its commits are here all the same.
  s1.isTooLarge = true;
  s1.onTake = () => void local.repositories.get(777)!.objects.add("c1");
  expect(await preserve({ final: false })).toEqual({ kind: "preserved" });
  expect(changeOf().occurrences).toMatchObject([{ points: [point("c1")], losses: [] }]);
  expect(preservation.told).toEqual([]);
});

test("what wrote there without an agent may have written more since", async () => {
  const { leave, inspect, local, s1, cease, preserve, changeOf } = await begin();
  leave("c1");
  await inspect();
  leave("c2");
  local.receiving = "damaged";
  const asked = { final: false, nothingRan: true };
  expect(await preserve(asked)).toMatchObject({ risk: { dataMissing: false } });
  s1.isBroken = true;
  expect(await preserve(asked)).toMatchObject({ risk: { dataMissing: true } });
  cease();
  expect(await preserve(asked)).toEqual({ kind: "loss-recorded" });
  const losses = [{ commits: commits("c2"), isDataMissing: true }];
  expect(changeOf().occurrences).toMatchObject([{ losses }]);
});

test("the episode of another sandbox is not of this one", async () => {
  const { leave, preserve, change, changeOf } = await begin();
  const other = {
    id: "e0",
    sandbox: "S2",
    isOpen: true,
    openedAt: "2026-12-26T10:00:00.000Z",
    lastTriedAt: "2026-12-26T10:00:00.000Z",
    cause: { code: "sandbox-silent", text: "x" },
    atRisk: [],
    isDataMissing: true,
    hasStash: false,
    nested: files(),
    isActive: false,
    discardedBy: null,
    askedBy: null,
  };
  change({ episodes: [other] });
  leave("c1");
  expect(await preserve()).toEqual({ kind: "preserved" });
  expect(changeOf().episodes).toEqual([other]);
});

test("one episode at a time: another try changes what it says, and another failure after it is another", async () => {
  const { leave, s1, local, preserve, changeOf, preservation } = await begin();
  leave("c1");
  s1.troubles.push(...silent);
  await preserve({ final: false });
  const [first] = changeOf().episodes;
  expect(first).toMatchObject({ cause: { code: "sandbox-silent" }, atRisk: [] });
  expect(first!.lastTriedAt).toBe(first!.openedAt);

  local.receiving = "full";
  await preserve({ final: false });
  const [second] = changeOf().episodes;
  expect(second).toMatchObject({
    openedAt: first!.openedAt,
    cause: { code: "installation-full" },
    atRisk: commits("c1"),
  });
  expect(second!.lastTriedAt > first!.lastTriedAt).toBe(true);

  local.receiving = null;
  await preserve({ final: false });
  leave("c2");
  local.receiving = "full";
  await preserve({ cessation: 2 });
  expect(changeOf().episodes).toMatchObject([{ isOpen: false }, { isOpen: true }]);
  const [closed] = changeOf().episodes;
  local.receiving = null;
  await preserve({ cessation: 2 });
  expect(changeOf().episodes).toMatchObject([closed!, { isOpen: false }]);
  expect(preservation.told).toEqual([
    "openEpisode S1 e1",
    "closeEpisode S1 e1",
    // The second try drew an identity too, and did not need it.
    "openEpisode S1 e3",
    "closeEpisode S1 e3",
    "release S1",
  ]);
});

test("the sandbox that ends while the work is looked for is not at risk: it is lost", async () => {
  const { leave, s1, preserve, sandboxSituation, changeOf } = await begin();
  leave("c1");
  s1.troubles.push(...silent);
  sandboxSituation.verify = async () => ({ kind: "ceased" });
  expect(await preserve({ final: false })).toEqual({ kind: "loss-recorded" });
  expect(changeOf().episodes).toEqual([]);
});

/** What was seen, the commit of the Factory, the commits, the record with the answer, the release, and the record of it. */
const writesOfAll = 6;
test("when all that was seen is safe, only the reference, the answer and the release are written", async () => {
  const { writes, preserve } = await begin();
  const { done } = writes;
  await preserve();
  expect(writes.done - done).toBe(4);
});

test("the final one, with files in no commit, has as many writes as the falls below", async () => {
  const { writes, leave, s1, preserve } = await begin();
  leave("c1", dirty);
  s1.rest = "e1";
  const { done } = writes;
  await preserve();
  expect(writes.done - done).toBe(writesOfAll);
});

test.each(Array.from({ length: writesOfAll + 1 }, (_, last) => last))(
  "a fall after %i writes, and then the sandbox is gone: what came is never lost, and the loss does not say it",
  async (last) => {
    const { writes, leave, s1, preserve, changeOf, cease, refs, preservation } = await begin();
    leave("c1", dirty);
    s1.rest = "e1";
    writes.last = writes.done + last;
    await preserve().catch(() => null);
    writes.last = Number.POSITIVE_INFINITY;
    cease();
    const hasCome = last > 2;
    expect(refs().some((ref) => ref.endsWith("/e1"))).toBe(hasCome);
    // The answer that was recorded is the one, whatever came later.
    expect(await preserve()).toEqual({ kind: last > 3 ? "preserved" : "loss-recorded" });
    // Before the first write, nobody had seen anything.
    const lost = { commits: last === 0 || hasCome ? [] : commits("c1"), isDataMissing: true };
    expect(changeOf().occurrences).toMatchObject([
      {
        points: hasCome ? [point("e1", { isEmergency: true })] : [],
        losses: last > 3 ? [] : [lost],
      },
    ]);
    expect(new Set(preservation.told)).toEqual(new Set(["release S1"]));
  },
);

test("only one of the two tips came before the fall: it is saved, and the loss has only the other", async () => {
  const { leave, local, preserve, cease, changeOf } = await begin();
  leave("d1", { branch: "c2", hasStash: true, nested: files("web/") });
  local.receiving = "damaged";
  await preserve();
  // As after a fall between the two.
  local.repositories.get(777)!.objects.add("d1");
  cease();
  expect(await preserve()).toEqual({ kind: "loss-recorded" });
  expect(changeOf().occurrences).toMatchObject([
    {
      points: [point("d1")],
      losses: [
        {
          commits: commits("c2", "c1"),
          isDataMissing: false,
          hasStash: true,
          nested: files("web/"),
        },
      ],
    },
  ]);
});

test("nobody works there after a final question: all that it saw came, and that is enough", async () => {
  const { leave, local, s1, preserve, changeOf, preservation } = await begin();
  leave("c1", { hasStash: true });
  local.receiving = "damaged";
  await preserve();
  local.receiving = null;
  local.repositories.get(777)!.objects.add("c1");
  s1.isBroken = true;
  expect(await preserve({ cessation: 2 })).toEqual({ kind: "preserved" });
  const losses = [{ commits: [], isDataMissing: false, hasStash: true }];
  expect(changeOf().occurrences).toMatchObject([{ points: [point("c1")], losses }]);
  expect(preservation.told.at(-1)).toBe("release S1");
});

test("after one that was not final, somebody may have worked there", async () => {
  const { leave, local, s1, preserve, cease, changeOf } = await begin();
  leave("c1");
  local.receiving = "damaged";
  expect(await preserve({ final: false })).toMatchObject({ risk: { dataMissing: false } });
  s1.isBroken = true;
  expect(await preserve({ cessation: 2 })).toMatchObject({ risk: { dataMissing: true } });
  cease();
  await preserve({ cessation: 2 });
  expect(changeOf().occurrences).toMatchObject([
    { losses: [{ commits: commits("c1"), isDataMissing: true }] },
  ]);
});

/** Not saved, and then saved: what each one owes to Resources, in order. */
const debts = ["openEpisode S1 e1", "closeEpisode S1 e1", "release S1"];
/** What was seen, the episode, what Resources was told, and the record of it. */
const writesOfFailure = 4;
/** What was seen, the commits, the record with the answer, and two for each thing that Resources was told. */
const writesOfSuccess = 7;

test("a failure and what comes after it have as many writes as the falls below", async () => {
  const { writes, leave, local, preserve } = await begin();
  leave("c1");
  local.receiving = "damaged";
  const { done } = writes;
  await preserve();
  expect(writes.done - done).toBe(writesOfFailure);
  local.receiving = null;
  await preserve();
  expect(writes.done - done).toBe(writesOfFailure + writesOfSuccess);
});

test.each(Array.from({ length: writesOfFailure + writesOfSuccess }, (_, last) => last))(
  "a fall after %i writes: the work loop tells Resources the rest, in order, and never lets go of what is at risk",
  async (last) => {
    const { writes, leave, local, preserve, create, preservation, changeOf } = await begin();
    leave("c1");
    writes.last = writes.done + last;
    local.receiving = "damaged";
    await preserve().catch(() => null);
    local.receiving = null;
    await preserve().catch(() => null);

    writes.last = Number.POSITIVE_INFINITY;
    await create().settle();
    const told = [...new Set(preservation.told)];
    expect(told).toEqual(debts.slice(0, told.length));
    expect(changeOf().debts).toEqual([]);
    const isSafe = changeOf().left.length > 0;
    expect(told.includes("release S1")).toBe(isSafe);
    expect(preservation.standIn.released.has("S1")).toBe(isSafe);
    const isOpen = changeOf().episodes.some((episode) => episode.isOpen);
    expect(preservation.standIn.episodes.has("S1")).toBe(isOpen);

    expect(await preserve()).toEqual({ kind: "preserved" });
    expect(preservation.standIn.released.has("S1")).toBe(true);
    expect(preservation.standIn.episodes.size).toBe(0);
  },
);

test("each sandbox has its own debts, and one that Resources refuses holds only itself", async () => {
  const { leave, local, preserve, create, preservation, change, changes, changeOf } = await begin();
  leave("c1");
  local.receiving = "damaged";
  // Another module, or a defect, opened it.
  await preservation.standIn.openEpisode({ resource: "S1", episode: "other" });
  await expect(preserve()).rejects.toThrow("has an open episode other than e1");
  change({ debts: [...changeOf().debts, { sandbox: "S2", act: "release" }] });
  const debts = [{ sandbox: "S9", act: "release" }] as const;
  changes.set(w2, { ...changes.get(w2)!, debts });
  await expect(create().settle()).rejects.toThrow("has an open episode other than e1");

  await preservation.standIn.closeEpisode({ resource: "S1", episode: "other" });
  await create().settle();
  expect([...preservation.standIn.released]).toEqual(["S2", "S9"]);
  expect([changeOf(), changes.get(w2)!].map((each) => each.debts)).toEqual([[], []]);
});
