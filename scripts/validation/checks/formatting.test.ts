import assert from "node:assert/strict";
import { test } from "node:test";
import { temporaryRepository } from "../temporary-repository.ts";
import { unreadFiles } from "./formatting.ts";

/** Where the check fails, in a tree with these files, versioned even when Git should ignore them. */
function accused(files: Readonly<Record<string, string>>): readonly string[] {
  const { root, git } = temporaryRepository(files);
  git("add", "--force", ...Object.keys(files));
  return unreadFiles(root).map(({ where }) => where);
}

const debt = "packages/steering/src/domain/debt.ts";

await test("a versioned file that Git ignores fails: no tool would read it", () => {
  const files = { "packages/steering/.gitignore": "debt.ts\n", [debt]: "export const a = 1;\n" };
  assert.deepEqual(accused(files), [debt]);
});

for (const [name, text] of [
  [".oxfmtrc.json", '{ "ignorePatterns": ["src/**"] }\n'],
  ["packages/steering/.oxfmtrc.jsonc", "{}\n"],
  ["packages/steering/oxfmt.config.ts", "export default {};\n"],
  [".prettierignore", "src\n"],
  [".editorconfig", "root = true\n"],
  ["packages/steering/.eslintignore", "*\n"],
] as const) {
  await test(`a file that changes what the tools read fails: ${name}`, () => {
    assert.deepEqual(accused({ [name]: text }), [name]);
  });
}
