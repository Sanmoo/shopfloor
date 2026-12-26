import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { API } from "typescript/sync";
import { accusations } from "./limits.ts";
import { createTree } from "./tree.ts";

// Each limit is proved by the planted violations. Here is what they cannot show: what a limit lets
// pass although it looks wrong, and which part it blames.

/** The accusations of a small tree, as `<file> <rule>`. */
function accused(files: Readonly<Record<string, string>>): readonly string[] {
  using api = new API();
  const tree = createTree(api, Object.keys(files), (file) => files[file] ?? "");
  return accusations(tree).map(({ file, rule }) => `${file} ${rule}`);
}

const list = (...include: readonly string[]) =>
  JSON.stringify({ extends: "../../tsconfig.base.json", include });
const domain = (text: string) => ({
  "src/steering/tsconfig.json": list("."),
  "src/steering/domain/one.ts": text,
});

await describe("bypasses", async () => {
  await test("a text, a template or a regular expression that looks like one passes", () => {
    const text = `
export const texts = ["// @ts-ignore", '/* node:coverage disable */', "declare module"];
export const template = \`// eslint-disable \${texts[0]} /* jscpd:ignore-start */\`;
export const expression = /\\/\\/ oxlint-disable /;
`;
    assert.deepEqual(accused(domain(text)), []);
  });

  await test("after a text with a comment inside, a real comment is still seen", () => {
    const text = 'export const url = "https://a.example"; // @ts-ignore\n';
    assert.deepEqual(accused(domain(text)), [
      "src/steering/domain/one.ts bypass/typescript-comment",
    ]);
  });

  await test("a rule that is not of a boundary is turned off in one line, with a reason", () => {
    const text = `
// oxlint-disable-next-line eslint/complexity, eslint(no-bitwise) -- one branch for each state
export const one = 1;
export const two = 2; // oxlint-disable-line eslint/no-magic-numbers -- the protocol says so
// uncovered -- the schema already refuses an empty list
if (one === two) throw new Error("never");
`;
    assert.deepEqual(accused(domain(text)), []);
  });

  await test("import() takes a text in quotes, except in the tools", () => {
    const text = (path: string) => `export const loaded = await import(${path});\n`;
    assert.deepEqual(accused(domain(text('"./two.ts"'))), []);
    for (const path of ["`./two.ts`", "name", '"./two" + ".ts"']) {
      const refused = ["src/steering/domain/one.ts bypass/import-without-quotes"];
      assert.deepEqual(accused(domain(text(path))), refused, path);
    }
    assert.deepEqual(accused({ "scripts/validation/one.ts": text("name") }), []);
  });

  await test("only is refused in tests, and is a common name in the rest", () => {
    const text = "export const only = (list: { only: number }) => list.only;\n";
    assert.deepEqual(accused(domain(text)), []);
    assert.deepEqual(accused({ "scripts/person/one.ts": text }), []);
    assert.deepEqual(accused({ "scripts/person/one.test.ts": text }), [
      "scripts/person/one.test.ts bypass/only",
    ]);
    assert.deepEqual(accused({ "scripts/validation/one.ts": text }), [
      "scripts/validation/one.ts bypass/only",
    ]);
  });
});

await describe("parts and permission lists", async () => {
  await test("each form that a part may have passes", () => {
    const files = {
      "src/assembly/tsconfig.json": list(".."),
      "src/assembly/factory.mjs": "",
      "src/dashboard/tsconfig.json": list(".", "../queries/api/overview.ts", "../shared/log"),
      "src/queries/tsconfig.json": list("."),
      "src/queries/api/overview.ts": "export type Overview = { readonly running: number };\n",
      "src/shared/tsconfig.json": list("."),
      "src/shared/log/index.ts": "",
      "src/README.md": "",
    };
    assert.deepEqual(accused(files), []);
  });

  await test("a name that every object has is not a part", () => {
    assert.deepEqual(accused({ "src/constructor/a.ts": "" }), [
      "src/constructor parts/unknown-folder",
    ]);
  });

  await test("a list has one accusation for each wrong entry", () => {
    const include = [
      ".",
      "../resources/domain/slot.ts",
      "../resources/api",
      "../steering/api/a.ts",
    ];
    const file = "src/engineering/tsconfig.json";
    assert.deepEqual(accused({ [file]: list(...include) }), [
      `${file} list/internal`,
      `${file} list/api-folder`,
      `${file} list/position`,
    ]);
  });
});

await describe("contracts", async () => {
  const contract = (text: string) => ({
    "src/definition/tsconfig.json": list("."),
    "src/definition/api/types.ts": text,
  });

  await test("types, comments and imports of types pass", () => {
    const text = `/** A comment. */
import type { Version } from "./version.ts";
export type { Version };
export interface Candidate {
  readonly version: Version;
}
`;
    assert.deepEqual(accused(contract(text)), []);
  });

  await test("a function that receives a function that returns a promise only lacks its cases", () => {
    const text = `export type Binding = {
  whileApplied<T>(work: (applied: string) => Promise<T>): Promise<{ kind: "done"; result: T }>;
};
`;
    assert.deepEqual(accused(contract(text)), [
      "src/definition/api/types.ts cases/function-in-types",
    ]);
  });
});

await describe("cases", async () => {
  const inverted = {
    "src/resources/tsconfig.json": list("."),
    "src/resources/api/slot-changes.ts":
      "export type SlotChanges = { tell(): Promise<{ kind: 'told' }> };\n",
    "src/resources/api-test/slot-changes.ts": `
export const slotChangesCases = contractCases<SlotChanges, Setup>('slot-changes', 'inverted', {});
export const slotChangesStandIn = () => {};
`,
    "src/resources/test/application/slot-changes.test.ts": "slotChangesCases('stand-in', setup);\n",
  };
  const lister = list(".", "../resources/api/slot-changes.ts");

  await test("the cases use their own subject and the common types", () => {
    const cases = "src/resources/api-test/slot-changes.ts";
    const withImports = (...paths: readonly string[]) => ({
      ...inverted,
      [cases]: `${paths.map((path) => `import type {} from "${path}";\n`).join("")}${inverted[cases]}`,
    });
    const own = ["../api/slot-changes.ts", "../api/types.ts"];
    assert.deepEqual(accused(withImports(...own)), []);
    const refused = [`${cases} cases/other-contract`];
    assert.deepEqual(accused(withImports(...own, "../api/images.ts")), refused);
    const exported = `export type * from "../api/images.ts";\n${inverted[cases]}`;
    assert.deepEqual(accused({ ...inverted, [cases]: exported }), refused);
  });

  const real = "await slotChangesCases('real', setup);\n";

  await test("every part that lists an inverted contract runs the real one, except the assembly", () => {
    const files = {
      ...inverted,
      "src/execution/tsconfig.json": lister,
      "src/execution/test/e2e/a.test.ts": real,
      "src/engineering/tsconfig.json": lister,
      "src/assembly/tsconfig.json": list(".."),
    };
    assert.deepEqual(accused(files), ["src/engineering/test cases/not-run-with-real"]);
  });

  await test("a call in a comment, in test/full/ or outside a test file does not count", () => {
    const files = {
      ...inverted,
      "src/execution/tsconfig.json": lister,
      "src/execution/test/e2e/a.test.ts": `// ${real}`,
      "src/execution/test/e2e/support.ts": real,
      "src/execution/test/full/a.test.ts": real,
    };
    assert.deepEqual(accused(files), ["src/execution/test cases/not-run-with-real"]);
  });
});
