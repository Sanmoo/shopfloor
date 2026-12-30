import { expect, test } from "vitest";
import { c1, owner, r1, requested } from "./installation.ts";

const S1 = { resource: "S1" };
const e1 = { owner, episode: "e1", act: "a1" };

/** Commands ran in the sandbox of `r1`, and the episode `e1` is open. */
async function atRisk() {
  const place = await requested();
  for (let rounds = 0; rounds < 3; rounds += 1) await place.round();
  expect(await place.sandboxes.request(r1)).toMatchObject({ kind: "ready" });
  await place.operation.run(c1);
  await place.preservation.openEpisode({ ...S1, episode: "e1" });
  const record = () => place.kept.get("S1")!;
  return { ...place, record };
}

test("a second act for the same episode discards nothing more, and the first one stays", async () => {
  const { discards, record } = await atRisk();
  expect(await discards.discard(e1)).toEqual({ kind: "released" });
  const after = record();
  expect(after).toMatchObject({
    openProtections: ["use"],
    discards: [{ episode: "e1", act: "a1" }],
    ending: null,
  });
  expect(await discards.discard({ ...e1, act: "a2" })).toEqual({ kind: "released" });
  expect(record()).toEqual(after);
});

test("the episode that opens after a discarded one needs an act of its own", async () => {
  const { discards, preservation, record } = await atRisk();
  await discards.discard(e1);
  await preservation.closeEpisode({ ...S1, episode: "e1" });
  await preservation.openEpisode({ ...S1, episode: "e2" });
  expect(await discards.discard({ owner, episode: "e2", act: "a2" })).toEqual({ kind: "released" });
  expect(record().discards).toEqual([
    { episode: "e1", act: "a1" },
    { episode: "e2", act: "a2" },
  ]);
});

test("what discards nothing records nothing", async () => {
  const { discards, preservation, record } = await atRisk();
  await preservation.closeEpisode({ ...S1, episode: "e1" });
  await preservation.openEpisode({ ...S1, episode: "e2" });
  const before = record();
  for (const [other, kind] of [
    [{}, "episode-closed"],
    [{ episode: "e3" }, "unknown-episode"],
    [{ episode: "e2", owner: { type: "work", unit: "W2" } as const }, "unknown-episode"],
  ] as const) {
    expect(await discards.discard({ ...e1, ...other })).toEqual({ kind });
  }
  expect(record()).toEqual(before);
});

test("the use is gone: the end begins in the same record as the discard", async () => {
  const { discards, sandboxes, writes, record } = await atRisk();
  await sandboxes.releaseUse(S1);
  writes.last = writes.done + 1;
  expect(await discards.discard(e1)).toEqual({ kind: "released" });
  expect(record()).toMatchObject({
    openProtections: [],
    discards: [{ act: "a1" }],
    ending: { reason: "vanished" },
  });
});

test("it stopped by itself: the discard only lets go of the preservation", async () => {
  const { discards, situation, world, record } = await atRisk();
  world.instances.get("i-1")!.state = "stopped";
  expect(await situation.verify(S1)).toEqual({ kind: "ceased" });
  expect(await discards.discard(e1)).toEqual({ kind: "released" });
  expect(record()).toMatchObject({ openProtections: ["use"], ending: null, outcome: "vanished" });
});
