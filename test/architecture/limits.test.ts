import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { API } from "typescript/sync";
import { accusations } from "./limits.ts";
import { createTree } from "./tree.ts";

/** The accusations of a small tree, as `<file> <rule>`. */
function accused(files: Readonly<Record<string, string>>): readonly string[] {
  using api = new API();
  const tree = createTree(api, Object.keys(files), (file) => files[file] ?? "");
  return accusations(tree).map(({ file, rule }) => `${file} ${rule}`);
}

const json = (value: object) => JSON.stringify(value);
const scripts = {
  types: "tsc -p . --pretty false",
  test: "node ../../scripts/validation/test-package.ts",
};

/** The two files that make a part, with what it depends on besides `shared`. */
function part(name: string, others: readonly string[] = [], fields: object = {}) {
  const dependencies = name === "shared" ? others : ["@factory/shared", ...others];
  const manifest = {
    name: `@factory/${name}`,
    version: "0.0.0",
    private: true,
    type: "module",
    scripts,
    dependencies: Object.fromEntries(dependencies.map((other) => [other, "*"])),
    ...fields,
  };
  return {
    [`packages/${name}/package.json`]: json(manifest),
    [`packages/${name}/tsconfig.json`]: json({
      extends: "../../tsconfig.base.json",
      include: ["."],
    }),
  };
}
const domain = (text: string) => ({
  ...part("steering"),
  "packages/steering/src/domain/one.ts": text,
});

/** A contract with its cases, all in place: each case below breaks one thing. */
const slots = {
  ...part("resources"),
  "packages/resources/src/api/slots.ts":
    "export type Slots = { request(): Promise<{ kind: 'granted' }> };\n",
  "packages/resources/api-test/slots.ts":
    "export const slotsCases = contractCases<Slots, Setup>('slots', 'provided', {});\nexport function slotsStandIn() {}\n",
  "packages/resources/test/e2e/slots.test.ts":
    "slotsCases('stand-in', setup);\nslotsCases('real', setup);\n",
};

/** One case for each rule that no other test here refuses. */
const refused: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  "bypass/ambient-declaration": domain("declare global {}\nexport {};\n"),
  "bypass/duplication-ignore": domain("/* jscpd:ignore-start */\n"),
  "bypass/eslint-comment": domain("// eslint-disable-next-line complexity -- the reason\n"),
  "bypass/linter-comment-beyond-a-line": domain("// oxlint-disable eslint/complexity -- why\n"),
  "bypass/linter-comment-on-boundary-rule": domain(
    "// oxlint-disable-next-line typescript/no-floating-promises -- the reason\n",
  ),
  "bypass/linter-comment-without-reason": domain("// oxlint-disable-next-line eslint/complexity\n"),
  "bypass/linter-comment-without-rule": domain("// oxlint-disable-next-line -- the reason\n"),
  "bypass/node-coverage": domain("/* node:coverage ignore next */\n"),
  "bypass/uncovered-without-reason": domain("// uncovered\n"),
  "cases/cases-without-function": {
    ...slots,
    "packages/resources/src/api/slots.ts": "export type Slots = { readonly taken: number };\n",
  },
  "cases/direction-not-spelled-out": {
    ...slots,
    "packages/resources/api-test/slots.ts":
      "export const slotsCases = contractCases<Slots, Setup>('slots', direction, {});\nexport function slotsStandIn() {}\n",
  },
  "cases/function-without-cases": {
    ...slots,
    "packages/resources/src/api/images.ts":
      "export type Images = { build(): Promise<{ kind: 'built' }> };\n",
  },
  "cases/missing-cases": {
    ...slots,
    "packages/resources/api-test/slots.ts": "export function slotsStandIn() {}\n",
  },
  "cases/missing-stand-in": {
    ...slots,
    "packages/resources/api-test/slots.ts":
      "export const slotsCases = contractCases<Slots, Setup>('slots', 'provided', {});\n",
  },
  "cases/not-run-with-stand-in": {
    ...slots,
    "packages/resources/test/e2e/slots.test.ts": "slotsCases('real', setup);\n",
  },
  "cases/repeated-subject": {
    ...slots,
    ...part("engineering"),
    "packages/engineering/src/api/slots.ts": "export type Taken = { readonly taken: number };\n",
  },
  "contract/executable-code": {
    ...slots,
    "packages/resources/src/api/types.ts": "export const slotLimit = 1;\n",
  },
  "contract/function-without-promise": {
    ...slots,
    "packages/resources/src/api/slots.ts":
      "export type Slots = { request(): Promise<{ kind: 'granted' }>; count(): number };\n",
  },
  "dependencies/dashboard-context": part("dashboard", ["@factory/resources"]),
  "dependencies/form": part("steering", [], { exports: { "./domain/*": "./src/domain/*.ts" } }),
  "dependencies/through-node-modules": domain(
    'import "../../node_modules/@factory/resources/src/domain/slot.ts";\n',
  ),
  "dependencies/without-shared": part("steering", [], { dependencies: {} }),
  "parts/loose-file": { "packages/loose.ts": "" },
  "parts/missing-file": { "packages/cli/src/command.ts": "" },
  "structure/contract-subfolder": {
    ...slots,
    "packages/resources/src/api/slots/request.ts": "export type Request = string;\n",
  },
  "structure/not-typescript": { ...part("steering"), "packages/steering/src/adapters/one.js": "" },
  "structure/outside-structure": {
    ...part("steering"),
    "packages/steering/src/helpers/one.ts": "",
  },
};

await describe("refuses", async () => {
  await test("nothing, in a contract with everything in place", () => {
    assert.deepEqual(accused(slots), []);
  });
  for (const [rule, files] of Object.entries(refused)) {
    await test(rule, () => {
      const rules = new Set(accused(files).map((accusation) => accusation.split(" ").at(-1)));
      assert.deepEqual([...rules], [rule]);
    });
  }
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
      "packages/steering/src/domain/one.ts bypass/typescript-comment",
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
      const refused = ["packages/steering/src/domain/one.ts bypass/import-without-quotes"];
      assert.deepEqual(accused(domain(text(path))), refused, path);
    }
    assert.deepEqual(accused({ "scripts/validation/one.ts": text("name") }), []);
  });

  await test("only is refused in tests, and is a common name in the rest", () => {
    const text = "export const only = (list: { only: number }) => list.only;\n";
    assert.deepEqual(accused(domain(text)), []);
    assert.deepEqual(accused({ "scripts/person/one.ts": text }), []);
    assert.deepEqual(
      accused({
        "scripts/person/package.json": json({ scripts }),
        "scripts/person/one.test.ts": text,
      }),
      ["scripts/person/one.test.ts bypass/only"],
    );
    assert.deepEqual(accused({ "scripts/validation/one.ts": text }), [
      "scripts/validation/one.ts bypass/only",
    ]);
  });
});

await describe("parts and dependencies", async () => {
  await test("each form that a part may have passes", () => {
    const main = { ...scripts, "test:main": `${scripts.test} --main` };
    const files = {
      ...part("assembly", ["@factory/dashboard"], { scripts: main }),
      "packages/assembly/src/factory.mjs": "",
      "packages/assembly/test/queue.feature": "",
      ...part("dashboard", ["@factory/queries"], {
        exports: { "./module": "./src/module.ts" },
      }),
      "packages/dashboard/test/pages/page.test.ts": "",
      ...part("queries"),
      "packages/queries/src/api/overview.ts": "export type Overview = { readonly a: number };\n",
      ...part("shared", ["zod"], {
        exports: { "./*": "./src/*/index.ts" },
        devDependencies: { graphql: "1.0.0" },
      }),
      "packages/shared/src/log/index.ts": 'import "zod/mini";\nimport "node:fs";\n',
      "packages/shared/src/provider-double/index.ts": 'export * from "graphql";\n',
      "packages/README.md": "",
    };
    assert.deepEqual(accused(files), []);
  });

  await test("a name that every object has is not a part", () => {
    assert.deepEqual(accused({ "packages/constructor/src/a.ts": "" }), [
      "packages/constructor parts/unknown-folder",
    ]);
  });

  await test("each wrong dependency has its accusation", () => {
    const others = ["resources", "engineering", "steering", "payments"];
    const files = part("engineering", ["zod", ...others.map((name) => `@factory/${name}`)]);
    const file = "packages/engineering/package.json";
    assert.deepEqual(accused(files), [
      `${file} dependencies/position`,
      `${file} dependencies/position`,
      `${file} dependencies/unknown-part`,
    ]);
  });

  await test("a library only for development does not go in the Release", () => {
    const files = {
      ...part("shared", [], { devDependencies: { graphql: "1.0.0", "@octokit/a": "1.0.0" } }),
      "packages/shared/src/log/index.ts":
        'import "graphql";\nexport const load = () => import("@octokit/a/b");\n',
      "packages/shared/test/log/log.test.ts": 'import "graphql";\n',
    };
    const refused = "packages/shared/src/log/index.ts dependencies/undeclared-library";
    assert.deepEqual(accused(files), [refused, refused]);
  });

  await test("a tool with tests is a package that runs them", () => {
    const manifest = "scripts/person/package.json";
    const file = "scripts/person/one.test.ts";
    assert.deepEqual(accused({ [manifest]: json({ scripts }), [file]: "" }), []);
    const refused = [`${file} dependencies/forgotten-test`];
    assert.deepEqual(accused({ [manifest]: json({}), [file]: "" }), refused);
    assert.deepEqual(accused({ [file]: "" }), refused);
    assert.deepEqual(accused({ "acceptance/one.test.ts": "" }), [
      "acceptance/one.test.ts dependencies/forgotten-test",
    ]);
    // It is not in the `workspaces` of the root.
    const outside = "test/e2e/one.test.ts";
    assert.deepEqual(accused({ "test/e2e/package.json": json({ scripts }), [outside]: "" }), [
      `${outside} dependencies/forgotten-test`,
    ]);
  });

  await test("a test with another ending would not run", () => {
    const [spec, module] = ["packages/steering/test/one.spec.ts", "scripts/person/one.test.mts"];
    const manifest = { "scripts/person/package.json": json({ scripts }) };
    assert.deepEqual(accused({ ...part("steering"), ...manifest, [spec]: "", [module]: "" }), [
      `${spec} dependencies/forgotten-test`,
      `${module} dependencies/forgotten-test`,
    ]);
  });
});

await describe("contracts", async () => {
  const contract = (text: string) => ({
    ...part("definition"),
    "packages/definition/src/api/types.ts": text,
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
      "packages/definition/src/api/types.ts cases/function-in-types",
    ]);
  });
});

await describe("cases", async () => {
  const inverted = {
    ...part("resources"),
    "packages/resources/src/api/slot-changes.ts":
      "export type SlotChanges = { tell(): Promise<{ kind: 'told' }> };\n",
    "packages/resources/api-test/slot-changes.ts": `
export const slotChangesCases = contractCases<SlotChanges, Setup>('slot-changes', 'inverted', {});
export const slotChangesStandIn = () => {};
`,
    "packages/resources/test/application/slot-changes.test.ts":
      "slotChangesCases('stand-in', setup);\n",
  };
  const implementation =
    'import type { SlotChanges } from "@factory/resources/api/slot-changes";\n';
  const execution = {
    ...inverted,
    ...part("execution", ["@factory/resources"]),
    "packages/execution/src/application/told.ts": implementation,
  };

  await test("the cases use their own subject and the common types", () => {
    const cases = "packages/resources/api-test/slot-changes.ts";
    const withImports = (...paths: readonly string[]) => ({
      ...inverted,
      [cases]: `${paths.map((path) => `import type {} from "${path}";\n`).join("")}${inverted[cases]}`,
    });
    const own = ["../src/api/slot-changes.ts", "../src/api/types.ts"];
    assert.deepEqual(accused(withImports(...own)), []);
    const refused = [`${cases} cases/other-contract`];
    assert.deepEqual(accused(withImports(...own, "../src/api/images.ts")), refused);
    const exported = `export type * from "../src/api/images.ts";\n${inverted[cases]}`;
    assert.deepEqual(accused({ ...inverted, [cases]: exported }), refused);
  });

  const real = "await slotChangesCases('real', setup);\n";

  await test("who imports an inverted contract in `src/` runs the real one, except the assembly", () => {
    const files = {
      ...execution,
      "packages/execution/test/e2e/a.test.ts": real,
      ...part("engineering", ["@factory/resources"]),
      "packages/engineering/src/module.ts": implementation,
      ...part("steering", ["@factory/resources"]),
      "packages/steering/test/doubles/changes.ts": implementation,
      "packages/assembly/src/program.ts": implementation,
    };
    assert.deepEqual(
      accused(files).filter((accusation) => !accusation.startsWith("packages/assembly parts/")),
      ["packages/engineering/test cases/not-run-with-real"],
    );
  });

  await test("a call in a comment or outside a test file does not count", () => {
    const files = {
      ...execution,
      "packages/execution/test/e2e/a.test.ts": `// ${real}`,
      "packages/execution/test/e2e/support.ts": real,
    };
    assert.deepEqual(accused(files), ["packages/execution/test cases/not-run-with-real"]);
  });
});
