import { expect, test } from "vitest";
import { decide, lastOf, type Release } from "./publication.ts";

const archive = "factory-0.2.0.tar.gz";
const wanted = { tag: "v0.2.0", commit: "c2", archive, sha256: "abc", last: "v0.1.0" };

const release = (tag_name: string, day: number, digest = "sha256:abc"): Release => ({
  id: day,
  tag_name,
  draft: false,
  published_at: `2026-12-0${day}T00:00:00Z`,
  assets: [{ name: archive, digest }],
});
const draft = (tag_name: string, id: number): Release => ({
  ...release(tag_name, id),
  draft: true,
  published_at: null,
});
const first = release("v0.1.0", 1);

test("the last one is the last that was published, in whatever order they come", () => {
  const releases = [first, draft("v0.3.0", 4), release("v0.2.0", 3), release("v0.1.1", 2)];
  expect(lastOf(releases)).toBe("v0.2.0");
  expect(lastOf([draft("v0.1.0", 1)])).toBe("");
});

test("only the drafts of this version are left over", () => {
  const mine = [draft("v0.2.0", 5), draft("v0.2.0", 6)];
  const releases = [draft("v0.3.0", 4), ...mine, first];
  expect(decide(releases, undefined, wanted)).toEqual({ kind: "publish", leftOver: mine });
});

test("with this commit and this file, it is already published", () => {
  const releases = [release("v0.2.0", 2), first];
  expect(decide(releases, "c2", wanted)).toEqual({ kind: "already-published" });
});

test.for([
  ["published from another commit", [release("v0.2.0", 2), first], "c1", "já está publicada"],
  ["published with another file", [release("v0.2.0", 2, "sha256:x"), first], "c2", "já está"],
  ["after a Release that the run did not see", [release("v0.1.1", 2), first], undefined, "v0.1.1"],
  ["without the Release that the run saw", [], undefined, "é nenhuma, e era v0.1.0"],
  ["with the tag in another commit", [first], "c1", "A tag v0.2.0 já existe"],
] as const)("%s, it is refused", ([, releases, tagged, reason]) => {
  expect(decide(releases, tagged, wanted)).toEqual({
    kind: "refused",
    message: expect.stringContaining(reason) as string,
  });
});
