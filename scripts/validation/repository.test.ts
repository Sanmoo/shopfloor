import assert from "node:assert/strict";
import { test } from "node:test";
import { ancestorOf, changedLines } from "./repository.ts";
import { temporaryRepository } from "./temporary-repository.ts";

const lines = (...texts: readonly string[]) => texts.map((text) => `${text}\n`).join("");

await test("only the lines that the change added or altered", () => {
  const { root, git, write, commit } = temporaryRepository({
    "altered.ts": lines("1", "2", "3", "4", "5"),
    "removed-line.ts": lines("1", "2", "3"),
    "old.ts": lines("1", "2"),
  });
  // What a person may have configured.
  git("config", "color.ui", "always");
  git("config", "diff.external", "false");
  git("config", "diff.interHunkContext", "9");
  const linesOf = (file: string) => changedLines("origin/main", root, file);

  write("altered.ts", lines("1", "two", "3", "4", "5", "6", "7"));
  commit();
  write("altered.ts", lines("1", "two", "3", "four", "5", "6", "7"));
  write("removed-line.ts", lines("1", "3"));
  git("mv", "old.ts", "renamed.ts");
  write("untracked.ts", lines("1", "2"));

  assert.deepEqual(linesOf("altered.ts"), [
    { first: 2, last: 2 },
    { first: 4, last: 4 },
    { first: 6, last: 7 },
  ]);
  assert.deepEqual(linesOf("removed-line.ts"), []);
  assert.deepEqual(linesOf("old.ts"), []);
  assert.deepEqual(linesOf("renamed.ts"), [{ first: 1, last: 2 }]);
  assert.deepEqual(linesOf("untracked.ts"), [{ first: 1, last: Infinity }]);
});

await test("the ancestor is the one of the remote base, and not of a namesake of this machine", () => {
  const { root, git, commit } = temporaryRepository();
  const base = git("rev-parse", "HEAD");
  commit();
  git("branch", "origin/main");
  git("tag", "origin/main");
  assert.equal(ancestorOf("origin/main", root), base);
  assert.equal(ancestorOf("HEAD", root), git("rev-parse", "HEAD"));
  // What the base gained after the branch started does not count.
  git("switch", "--quiet", "--create", "lower", base);
  commit("test: y");
  git("switch", "--quiet", "main");
  assert.equal(ancestorOf("lower", root), base);
});

await test("without a base, or without a common history, nobody knows what changed", () => {
  const { root, git } = temporaryRepository();
  git("branch", "unrelated", git("commit-tree", "HEAD^{tree}", "-m", "unrelated"));
  assert.throws(() => ancestorOf("origin/gone", root), /a base não existe neste repositório/);
  assert.throws(() => ancestorOf("unrelated", root), /não há história comum com a base/);
});
