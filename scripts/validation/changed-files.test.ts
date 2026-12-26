import assert from "node:assert/strict";
import { test } from "node:test";
import { changedLines } from "./changed-files.ts";
import { exampleRepository } from "./example-repository.ts";

const lines = (...texts: readonly string[]) => texts.map((text) => `${text}\n`).join("");

await test("only the lines that the change added or altered", () => {
  const { root, git, write, commit } = exampleRepository({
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
