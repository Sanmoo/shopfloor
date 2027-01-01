import { expect, test } from "vitest";
import { newMerge } from "../../src/domain/merge.ts";
import {
  dueOf,
  noPullRequest,
  observed,
  pendingMerge,
  settledWith,
} from "../../src/domain/own-pull-request.ts";
import { looked, newPublication } from "../../src/domain/publication.ts";

const at = "2026-12-26T10:00:00.000Z";
const asked = { attempt: 1, request: 1, version: "c1", title: "T", body: "B", show: [] };
const change = { versions: [{ tip: "c1", promotedAt: at }] };
const open = { number: 7, node: "PR_7", url: "https://x", state: "open" } as const;
const published = looked(
  newPublication({ unit: "w1", run: "r1", position: "1" }, asked, at),
  0,
  { kind: "linked", branch: "factory/42", pullRequest: open },
  at,
);

test("the link comes from the publication that made it, only once: what was seen of it later stays", () => {
  const linked = settledWith(noPullRequest, [published], change);
  expect(linked).toEqual({ tip: "c1", linked: { ...open, readAt: null, merge: null } });
  const closed = { ...linked, linked: { ...known, state: "closed" } } as const;
  expect(settledWith(closed, [published], change)).toBe(closed);
});

const earlier = "2026-12-26T09:59:00.000Z";
const later = "2026-12-26T10:01:00.000Z";
const known = { ...open, readAt: at, merge: null };
const merged = { ...known, state: "merged", merge: newMerge(at) } as const;
type State = typeof open.state | "closed" | "merged";
const seen = (state: State, sentAt: string) => ({
  sentAt,
  state,
  url: open.url,
  landing: null,
});
test("a newer reading takes the place of the one before it", () => {
  expect(observed({ ...known, readAt: null }, seen("open", at), at)).toEqual(known);
  for (const state of ["closed", "merged", "open"] as const) {
    const merge = state === "merged" ? newMerge(later) : null;
    const next = { ...known, state, readAt: later, merge };
    expect(observed(known, seen(state, later), later)).toEqual(next);
  }
  // Somebody opened it again.
  const closed = { ...known, state: "closed" } as const;
  expect(observed(closed, seen("open", later), later)).toEqual({ ...known, readAt: later });
  // The repository has another name.
  const moved = { ...seen("open", later), url: "https://y" };
  expect(observed(known, moved, later)).toEqual({ ...known, url: "https://y", readAt: later });
});

test("one that left before, or at the same time, changes nothing", () => {
  for (const sentAt of [earlier, at])
    for (const state of ["closed", "merged", "open"] as const)
      expect(observed(known, seen(state, sentAt), later)).toBe(known);
});

test("what was merged is never open nor closed again, whatever a reading shows", () => {
  for (const state of ["open", "closed"] as const)
    for (const readAt of [null, at])
      for (const sentAt of [earlier, later]) {
        const before = { ...merged, readAt };
        expect(observed(before, seen(state, sentAt), later)).toBe(before);
      }
  expect(observed(merged, seen("merged", later), later)).toEqual({ ...merged, readAt: later });
});

test("after the clock went back, a reading of now counts more than one of the future", () => {
  expect(observed(known, seen("closed", earlier), earlier)).toMatchObject({
    state: "closed",
    readAt: earlier,
  });
});

test("it was merged before the Factory saw that it was there: nobody looks for the commit before a reading says it", () => {
  const born = looked(
    newPublication({ unit: "w1", run: "r1", position: "1" }, asked, at),
    0,
    { kind: "linked", branch: "factory/42", pullRequest: { ...open, state: "merged" } },
    later,
  );
  const own = settledWith(noPullRequest, [born], change);
  // When it was due.
  const linked = { ...open, state: "merged", readAt: null, merge: newMerge(later) };
  expect(own).toEqual({ tip: "c1", linked });
  expect(dueOf(own.linked!)).toBeNull();
  expect(pendingMerge("w1", own)).toEqual({
    effect: "w1/integration",
    type: "integration",
    since: later,
    lastCheckedAt: null,
  });
});

test("each reading of a merge has its commit looked for once, then the outcome is told once, and no reading changes it", () => {
  const landing = { commit: "m1", branch: "main", repository: "acme/app" };
  const first = observed(known, { ...seen("merged", later), landing }, "2026-12-26T10:01:30.000Z");
  expect(first).toMatchObject({ state: "merged", merge: { seenAt: later, landing } });
  expect(dueOf(first)).toEqual({ kind: "seek", readAt: later, landing });
  const sought = { ...first, merge: { ...first.merge!, soughtAt: later } };
  expect(dueOf(sought)).toBeNull();
  const last = "2026-12-26T10:02:00.000Z";
  // GitHub stops saying the commit that it said.
  const again = observed(sought, seen("merged", last), last);
  expect(dueOf(again)).toEqual({ kind: "seek", readAt: last, landing });

  const merge = { ...first.merge!, outcome: "integrated" } as const;
  const determined = { ...first, merge };
  expect(dueOf(determined)).toEqual({ kind: "tell", outcome: "integrated" });
  expect(pendingMerge("w1", { tip: "c1", linked: determined })).toBeNull();
  expect(dueOf({ ...first, merge: { ...merge, isTold: true } })).toBeNull();
  const other = { ...landing, commit: "m2", branch: "release" };
  for (const state of ["open", "closed", "merged"] as const)
    expect(observed(determined, { ...seen(state, last), landing: other }, last)).toBe(determined);
});
