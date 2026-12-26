import assert from "node:assert/strict";
import { test } from "node:test";
import { exampleRepository } from "../example-repository.ts";
import { fakeClock } from "../fake-clock.ts";
import { validate } from "../validate.ts";
import { formatting } from "./formatting.ts";

/** Where the check fails, in a tree with these files, versioned even when Git should ignore them. */
async function accused(files: Readonly<Record<string, string>>): Promise<readonly string[]> {
  const example = exampleRepository(files);
  example.git("add", "--force", ...Object.keys(files));
  const options = { mode: "ci", base: "origin/main", root: example.root } as const;
  const { failures } = await validate({ ...options, checks: [formatting], clock: fakeClock() });
  return failures.map(({ where }) => where);
}

const debt = "src/steering/domain/debt.ts";

await test("a file out of the form fails", async () => {
  assert.deepEqual(await accused({ [debt]: "export const a = 1\n" }), ["formatação"]);
});

await test("a versioned file that Git ignores fails: no tool would read it", async () => {
  const files = { "src/steering/.gitignore": "debt.ts\n", [debt]: "export const a = 1;\n" };
  assert.deepEqual(await accused(files), [debt]);
});

for (const [name, text] of [
  [".oxfmtrc.json", '{ "ignorePatterns": ["src/**"] }\n'],
  ["src/steering/.oxfmtrc.jsonc", "{}\n"],
  ["src/steering/oxfmt.config.ts", "export default {};\n"],
  [".prettierignore", "src\n"],
  [".editorconfig", "root = true\n"],
  ["src/steering/.eslintignore", "*\n"],
] as const) {
  await test(`a file that changes what the tools read fails: ${name}`, async () => {
    assert.deepEqual(await accused({ [name]: text }), [name]);
  });
}
