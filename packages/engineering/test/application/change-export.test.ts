import { expect, test } from "vitest";
import type { Occurrence } from "../../src/domain/change.ts";
import { historyIn } from "../doubles/repositories.ts";
import { graph, w1, w2 } from "./installation.ts";
import { activity, begin, type Place, point } from "./working.ts";

const into = "/home/ana";
const { run, position } = activity;
const occurrence = (other: Partial<Occurrence>): Occurrence => ({
  run,
  position,
  isOpen: true,
  mayModify: true,
  entry: "a1",
  points: [],
  losses: [],
  ...other,
});

/** These commits are in the local repository, for W1. */
function keep({ local }: Place, ...commits: readonly string[]) {
  const { objects, refs } = local.repositories.get(777)!;
  for (const commit of commits) {
    for (const each of historyIn(graph)(commit)) objects.add(each);
    refs.set(`refs/units/${w1}/${commit}`, commit);
  }
}

const exportFrom = (place: Place, unit = w1) => place.create().exportCommits({ unit, into });
const reference = (commit: string, role: string, incomplete: boolean) => ({
  name: `refs/units/${w1}/${commit}`,
  commit,
  role,
  incomplete,
});

test("all that is kept leaves, each commit once, also what a fall left out of the records", async () => {
  const place = await begin();
  const { change, local, folders } = place;
  change({
    versions: ["d1", "c1"].map((tip) => ({ tip, promotedAt: "" })),
    occurrences: [
      occurrence({
        isOpen: false,
        points: [point("e1", { refusal: "content-changed" }), point("e2")],
      }),
      occurrence({
        position: "1",
        entry: "c1",
        points: [point("c1"), point("c2"), point("x1", { refusal: "unrelated-history" })],
      }),
    ],
    loose: ["e2", "c1"],
  });
  keep(place, "d1", "c1", "c2", "x1", "e1", "e2", "empty");
  // The unit read the target again before it had a start.
  keep(place, "a2");
  local.repositories.get(777)!.refs.set("refs/targets/main", "a2");

  const expected = [
    reference("c1", "version", false),
    reference("c2", "progress", false),
    reference("e2", "loose", true),
    // `e2` has it behind.
    reference("e1", "loose", true),
    reference("x1", "loose", true),
    // An old version, and the current one does not have it behind.
    reference("d1", "loose", true),
    reference("empty", "loose", true),
  ];
  expect(await exportFrom(place)).toEqual({
    kind: "exported",
    file: `${into}/${w1}.bundle`,
    dependsOn: "a1",
    references: expected,
    missing: [],
  });
  expect(folders.get(into)!.get(`${w1}.bundle`)).toEqual(expected.map(({ name }) => name));
});

test("what the agent made over a commit of the Factory is incomplete too", async () => {
  const place = await begin();
  const points = [point("e1", { isEmergency: true }), point("e2")];
  place.change({ occurrences: [occurrence({ points })] });
  keep(place, "e1", "e2");
  expect(await exportFrom(place)).toMatchObject({
    references: [reference("e2", "progress", true)],
  });
});

test("what the target already has is not something that is kept", async () => {
  const place = await begin();
  // The agent went back to an old commit.
  place.change({ startCommit: "c1", loose: ["a1"] });
  keep(place, "c1");
  expect(await exportFrom(place)).toEqual({ kind: "nothing-kept" });
  expect(await exportFrom(place, w2)).toEqual({ kind: "nothing-kept" });
});

test("without the local copy, what matters is whether something was kept", async () => {
  const place = await begin();
  place.local.repositories.clear();
  expect(await exportFrom(place)).toEqual({ kind: "nothing-kept" });
  // It came back for a unit of another branch.
  place.local.repositories.set(777, { objects: new Set(["b1"]), refs: new Map() });
  expect(await exportFrom(place)).toEqual({ kind: "nothing-kept" });
  place.change({ occurrences: [], loose: ["e2", "c1"] });
  expect(await exportFrom(place)).toEqual({ kind: "commits-missing" });
});

test("what is whole leaves, and the answer says what is gone, also what a later point took the place of", async () => {
  const place = await begin();
  place.change({
    occurrences: [occurrence({ points: [point("d1"), point("c1")] })],
    loose: ["e2"],
  });
  keep(place, "c1", "e2");
  place.local.repositories.get(777)!.objects.delete("e2");
  expect(await exportFrom(place)).toMatchObject({
    references: [reference("c1", "progress", false)],
    missing: ["e2", "d1"],
  });
  place.local.repositories.get(777)!.objects.delete("c1");
  place.change({ occurrences: [], loose: ["e2", "c1"] });
  expect(await exportFrom(place)).toEqual({ kind: "commits-missing" });
});

test("nothing is written when nobody knows what a commit has", async () => {
  const place = await begin();
  place.change({ occurrences: [occurrence({ points: [point("c1")] })] });
  keep(place, "c1");
  place.local.studying = "files";
  await expect(exportFrom(place)).rejects.toThrow("nobody knows what the commit c1 has");
  place.local.checking = "failed";
  await expect(exportFrom(place)).rejects.toThrow("nobody knows whether the commit a1 is whole");
  expect(place.folders.get(into)!.size).toBe(0);
});
