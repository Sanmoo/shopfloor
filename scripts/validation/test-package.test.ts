import assert from "node:assert/strict";
import { rmSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { temporaryAssembly, temporaryRepository } from "./temporary-repository.ts";
import { testMainScenarios, testPackage } from "./test-package.ts";

const passes = `import { test } from "node:test";
await test("passes", () => {});
`;
/** Loads a file and covers nothing more. */
const loads = (path: string) => `import "${path}";\n${passes}`;
const code = "export const unused = () => 1;\n";

async function placesOf(folder: string, files: Readonly<Record<string, string>>) {
  const planted = Object.entries(files).map(([file, text]) => [`${folder}/${file}`, text]);
  const { root } = temporaryRepository(Object.fromEntries(planted));
  const { failures, notes } = await testPackage(join(root, folder));
  return { places: failures.map(({ where }) => where), notes };
}

await test("every test of the package runs, wherever it is, and the skip of a contract is told", async () => {
  const { places, notes } = await placesOf("packages/cli", {
    "test/a.test.ts": `import { test } from "node:test";
await test("bad", () => { throw new Error("boom"); });
await test("other", { skip: "contract: no queue" }, () => {});
`,
    "test/deep/empty.test.ts": "",
    "test/support.ts": "throw new Error('not a test');\n",
  });
  assert.deepEqual(places, ["test/a.test.ts > bad", "test/deep/empty.test.ts"]);
  assert.deepEqual(notes, ["test/a.test.ts > other: no queue"]);
});

await test("a package without tests says so, and what they should cover fails", async () => {
  const files = { "src/api/a.ts": code, "src/unused.ts": code };
  const found = { places: ["src/unused.ts"], notes: ["sem testes"] };
  assert.deepEqual(await placesOf("packages/cli", files), found);
  assert.deepEqual(await placesOf("scripts/release", files), { ...found, places: [] });
});

await test("a part has to cover its `src/`, except for contracts and the mechanisms of tests", async () => {
  const { places } = await placesOf("packages/shared", {
    "src/api/a.ts": code,
    "src/controlled-clock/index.ts": code,
    "src/sqlite/index.ts": code,
    "src/sqlite/used.ts": "export const used = 1;\n",
    "test/sqlite/support.ts": code,
    "test/sqlite/used.test.ts": loads("../../src/sqlite/used.ts"),
    "api-test/a.ts": code,
  });
  assert.deepEqual(places, ["src/sqlite/index.ts"]);
});

for (const folder of ["packages/assembly", "scripts/release"]) {
  await test(`there is no coverage in ${folder}`, async () => {
    const files = { "src/unused.ts": code, "test/a.test.ts": passes };
    assert.deepEqual(await placesOf(folder, files), { places: [], notes: [] });
  });
}

const feature = (tag: string, step: string) => `# language: pt
${tag}
Funcionalidade: x
  Cenário: x
    Dado ${step}
`;

await test("the assembly runs every scenario, and by themselves the main ones", async () => {
  const folder = temporaryAssembly({
    // Gherkin does not ask for a space between two tags, and a comment may follow them.
    "test/main.feature": feature("@lento@principal # x", "nada"),
    "test/other.feature": feature("@principal-não # @principal", "nada"),
  });
  const places = async (test: typeof testPackage) =>
    (await test(folder)).failures.map(({ where }) => where);
  assert.deepEqual(await places(testPackage), ["test/main.feature > x", "test/other.feature > x"]);
  assert.deepEqual(await places(testMainScenarios), ["test/main.feature > x"]);
  rmSync(join(folder, "test/main.feature"));
  assert.deepEqual(await testMainScenarios(folder), {
    failures: [],
    notes: ["ainda não há nenhum cenário principal"],
  });
});
