import { expect, test } from "vitest";
import {
  integrationOf,
  landed,
  type Merge,
  newMerge,
  type Search,
  sought,
} from "../../src/domain/merge.ts";

const at = (time: string) => `2026-12-26T${time}.000Z`;
const landing = { commit: "m1", branch: "release", repository: "acme/app" };
const merge = landed(newMerge(at("10:00:00")), landing);
/** After the reading of a cycle that began then. */
const search = (time: string, has: Search["has"], other: Partial<Search> = {}): Search => ({
  target: "main",
  commit: "m1",
  readAt: at(time),
  cycle: at(time),
  has,
  ...other,
});
const after = (...searches: readonly Search[]) => integrationOf(searches.reduce(sought, merge));

const undetermined = { kind: "undetermined" };
const integrated = { kind: "integrated" };
const elsewhere = { kind: "integrated-elsewhere", branch: "release" };
test.for<[name: string, searches: Search[], outcome: object]>([
  ["nobody looked yet", [], undetermined],
  ["the target has the commit", [search("10:00:00", "yes")], integrated],
  ["it does not have it, once", [search("10:00:00", "no")], undetermined],
  ["twice", [search("10:00:00", "no"), search("10:01:00", "no")], elsewhere],
  ["only the second time", [search("10:00:00", "no"), search("10:01:00", "yes")], integrated],
  [
    "no answer ever came",
    ["10:00:00", "10:01:00", "10:02:00"].map((time) => search(time, "failed")),
    undetermined,
  ],
  [
    "no answer came between two times",
    [search("10:00:00", "no"), search("10:01:00", "failed"), search("10:02:00", "no")],
    elsewhere,
  ],
  [
    "no answer came after it",
    [search("10:00:00", "no"), search("10:01:00", "failed")],
    undetermined,
  ],
  [
    "twice in the same cycle",
    [search("10:00:00", "no"), search("10:05:00", "no", { cycle: at("10:00:00") })],
    undetermined,
  ],
  [
    "twice, and no cycle began yet",
    [search("10:00:00", "no", { cycle: null }), search("10:05:00", "no", { cycle: null })],
    undetermined,
  ],
  [
    "the clock went back between the two",
    [search("10:00:00", "no"), search("09:01:00", "no")],
    undetermined,
  ],
  [
    "and then it was a minute later",
    [search("10:00:00", "no"), search("09:01:00", "no"), search("09:02:00", "no")],
    elsewhere,
  ],
  [
    "the last cycle is of before the clock went back",
    [search("09:01:00", "no"), search("09:01:05", "no", { cycle: at("10:00:00") })],
    undetermined,
  ],
  [
    "a later one shows it after all",
    [search("10:00:00", "no"), search("10:01:00", "no"), search("10:02:00", "yes")],
    elsewhere,
  ],
  [
    "later ones do not show it any more",
    [search("10:00:00", "yes"), search("10:01:00", "no"), search("10:02:00", "no")],
    integrated,
  ],
  [
    "GitHub says that it went to the target, which never shows it",
    ["10:00:00", "10:01:00", "12:00:00"].map((time) => search(time, "no", { target: "release" })),
    undetermined,
  ],
  ["it was another commit", [search("10:00:00", "yes", { commit: "m2" })], undetermined],
])("into which branch it was merged: %s", ([, searches, outcome]) => {
  expect(after(...searches)).toEqual(outcome);
});

test("what GitHub says of the commit is kept, and another commit begins to be denied again", () => {
  const missed: Merge = sought(merge, search("10:00:00", "no"));
  expect(missed.missedAt).toBe(at("10:00:00"));
  expect(landed(missed, null)).toBe(missed);
  expect(landed(missed, { ...landing, repository: "acme/new" })).toEqual({
    ...missed,
    landing: { ...landing, repository: "acme/new" },
  });
  const other = { ...landing, commit: "m2" };
  expect(landed(missed, other)).toEqual({ ...missed, landing: other, missedAt: null });
});
