import { expect, test } from "vitest";
import { noPullRequest, observed, settledWith } from "../../src/domain/own-pull-request.ts";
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
  expect(linked).toEqual({ tip: "c1", linked: { ...open, readAt: null } });
  const closed = { ...linked, linked: { ...open, state: "closed", readAt: at } } as const;
  expect(settledWith(closed, [published], change)).toBe(closed);
});

const earlier = "2026-12-26T09:59:00.000Z";
const later = "2026-12-26T10:01:00.000Z";
const known = { ...open, readAt: at };
const merged = { ...known, state: "merged" } as const;
type State = typeof open.state | "closed" | "merged";
const seen = (state: State, sentAt: string) => ({ sentAt, state, url: open.url });
test("a newer reading takes the place of the one before it", () => {
  expect(observed({ ...open, readAt: null }, seen("open", at), at)).toEqual(known);
  for (const state of ["closed", "merged", "open"] as const)
    expect(observed(known, seen(state, later), later)).toEqual({ ...known, state, readAt: later });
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
