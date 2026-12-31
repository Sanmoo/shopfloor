import { rename } from "node:fs/promises";
import { join } from "node:path";
import { expect, test } from "vitest";
import { w1 } from "./engineering.ts";
import { working } from "./working.ts";

test("the team gives up only what is nowhere else: what came before a fall comes back, and the next agent reads the rest", async (t) => {
  const place = await working(t);
  const { commit, inside, preserve, prepare, database, changeOf, vanish, module } = place;
  const { sandboxOperation, sandboxPreservation, sandboxSituation, logged } = place;
  const c1 = await commit("c1");
  const take = sandboxOperation.takeFile.bind(sandboxOperation);
  sandboxOperation.takeFile = async () => ({ kind: "missing" });
  const failed = await preserve();
  expect(failed).toMatchObject({ kind: "not-preserved", risk: { safePoint: place.start } });
  const episode = changeOf().episodes[0]!.id;
  const known = { unit: w1, episode };
  expect(await module().preservationRisk.read(known)).toMatchObject({
    safePoint: null,
    atRisk: [{ commit: c1, subject: "c1" }],
  });

  sandboxOperation.takeFile = take;
  database.transaction((db) =>
    db.run(`CREATE TRIGGER fall BEFORE INSERT ON answers
      BEGIN SELECT RAISE(ABORT, 'the process fell'); END`),
  );
  await expect(preserve()).rejects.toThrow("the process fell");
  database.transaction((db) => db.run("DROP TRIGGER fall"));
  logged.length = 0;
  // The start does not stop at a repository that cannot be read, and nothing is taken as lost.
  const objects = join(place.folderOf(777), "objects");
  await rename(objects, `${objects}-away`);
  await place.restart();
  const unknown = { code: "work-not-looked-for", unit: w1, sandbox: "S1" };
  expect(logged.splice(0)).toContainEqual(expect.objectContaining(unknown));
  expect(await module().preservationRisk.read(known)).toMatchObject({ atRisk: [{ commit: c1 }] });
  await rename(`${objects}-away`, objects);
  (await place.restart()).start();
  expect(await module().preservationRisk.read(known)).toMatchObject({ safePoint: c1, atRisk: [] });

  const c2 = await commit("c2");
  await inside("echo later > code.txt; git stash --quiet");
  sandboxOperation.takeFile = async () => ({ kind: "missing" });
  await preserve(2);
  logged.length = 0;
  const atRisk = [{ commit: c2, subject: "c2" }];
  expect(await module().preservationRisk.read(known)).toMatchObject({ atRisk, dataMissing: true });

  // Resources lets go of it first.
  sandboxPreservation.released.add("S1");
  const act = { ...known, act: "act-1" };
  expect(await module().preservationRisk.discarded(act)).toEqual({ kind: "recorded" });
  expect(sandboxPreservation.episodes.size).toBe(0);
  sandboxSituation.situations.set("S1", { kind: "alive" });
  sandboxOperation.disconnect("S1");
  expect(await preserve(3)).toEqual({ kind: "loss-recorded" });
  vanish("S1");
  await module().resourceChanges.changed({ owner: { type: "work", unit: w1 } });
  expect(await prepare({ attempt: 2, sandbox: "S2" })).toMatchObject({
    checkouts: [{ commit: c1 }],
    recovery: [
      { code: "restored" },
      { code: "stash-lost" },
      { code: "commits-lost", text: `These commits were lost: ${c2.slice(0, 7)}.` },
    ],
  });
  expect(changeOf().occurrences[0]!.losses).toHaveLength(1);
  await place.expectSound();
});
