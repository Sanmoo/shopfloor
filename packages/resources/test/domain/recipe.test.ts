import { createHash } from "node:crypto";
import { expect, test } from "vitest";
import { recipeOf } from "../../src/domain/recipe.ts";

const sha256 = (content: string | Uint8Array) => createHash("sha256").update(content).digest("hex");
const file = (path: string, content: string, executable = false) => ({
  path,
  content: new TextEncoder().encode(content),
  executable,
});
const dockerfile = file("Dockerfile", "FROM debian:13\n");
const script = file("run.sh", "true\n");
const files = [dockerfile, script];
const part = { addition: "CMD []\n", contract: "c1", program: "p1", type: "lizard" };

// Calculated outside, with `sha256sum`.
const recipe = "5a888ecc3093299b88cdc087e149a83f95e5f9822a2465d171390813dd838742";

test("the recipe, in any order of the files", () => {
  expect(recipeOf(files, part, sha256)).toBe(recipe);
  expect(recipeOf(files.toReversed(), part, sha256)).toBe(recipe);
});

test.each([
  { what: "one byte of a file", of: [dockerfile, file("run.sh", "true ")] },
  { what: "the permission to run", of: [dockerfile, { ...script, executable: true }] },
  { what: "the program", with: { ...part, program: "p2" } },
  { what: "the contract", with: { ...part, contract: "c2" } },
  { what: "what the Factory adds", with: { ...part, addition: "CMD []" } },
])("$what changes it", ({ of = files, with: other = part }) => {
  expect(recipeOf(of, other, sha256)).not.toBe(recipe);
});
