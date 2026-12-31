import { AsyncLocalStorage } from "node:async_hooks";
import { expect, test } from "vitest";
import { w1 } from "./installation.ts";
import { begin, dirty } from "./working.ts";

/** Somebody asks each time that the operations of the place wait for something, or record it. `heard`: each answer that is not the same as the one before it. */
async function overheard() {
  const place = await begin();
  const reader = place.create();
  const heard: object[] = [];
  const asked: Promise<void>[] = [];
  const ask = async () => {
    const refs = place.refs();
    const now = await reader.changeSituation.read({ unit: w1 });
    if (now.kind !== "known") throw new Error(now.kind);
    const { points, episodes, losses } = now;
    for (const commit of points) expect(refs).toContain(`refs/units/${w1}/${commit}`);
    const answer = {
      kept: points,
      atRisk: episodes.length,
      lost: losses.map((loss) => [loss.cause.code, ...loss.lost.map(({ commit }) => commit)]),
    };
    if (JSON.stringify(answer) !== JSON.stringify(heard.at(-1))) heard.push(answer);
  };
  const { changes, local, s1 } = place;
  const set = changes.set.bind(changes);
  changes.set = (unit, change) => {
    set(unit, change);
    asked.push(ask());
    return changes;
  };
  s1.delay = async () => void asked.push(ask());
  local.wait = async () => void asked.push(ask());
  return {
    ...place,
    discard: () => reader.discarded({ unit: w1, episode: "e1", act: "act-1" }),
    heard: async () => {
      await Promise.all(asked);
      return heard.splice(0);
    },
  };
}
const nothing = { kept: [], atRisk: 0, lost: [] };

test("asked while the Factory saves some work: it is at risk until it is recorded, and only then it is kept", async () => {
  const { leave, s1, local, preserve, heard } = await overheard();
  leave("c1", dirty);
  s1.rest = "e1";
  local.receiving = "damaged";
  await preserve({ final: false });
  local.receiving = null;
  await preserve();
  expect(await heard()).toEqual([nothing, { ...nothing, atRisk: 1 }, { ...nothing, kept: ["e1"] }]);
});

test("asked while the team gives up what the Factory still saves: what comes all the same is not lost", async () => {
  const { leave, s1, local, preserve, discard, heard } = await overheard();
  leave("c1");
  local.receiving = "damaged";
  await preserve({ final: false });
  local.receiving = null;
  const outside = AsyncLocalStorage.snapshot();
  const ask = s1.delay;
  s1.onTake = () => {
    s1.delay = async () => {
      s1.delay = ask;
      await outside(discard);
    };
  };
  await preserve();
  expect(await heard()).toEqual([
    nothing,
    { ...nothing, atRisk: 1 },
    { ...nothing, lost: [["discarded", "c1"]] },
    { ...nothing, kept: ["c1"], lost: [["discarded"]] },
  ]);
});
