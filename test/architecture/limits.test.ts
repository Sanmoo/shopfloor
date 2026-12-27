import { API } from "typescript/sync";
import { describe, expect, test } from "vitest";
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
  test: "vitest run --config ../../vitest.config.ts",
};

/** The two files that make a part, with what it depends on besides `shared`. */
function part(name: string, others: readonly string[] = [], fields: object = {}) {
  const dependencies = name === "shared" ? others : ["@factory/shared", ...others];
  const manifest = {
    name: `@factory/${name}`,
    version: "0.0.0",
    private: true,
    type: "module",
    scripts: { ...scripts, duplication: "jscpd --threshold 3 src" },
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
  "bypass/coverage-comment": domain("/* v8 ignore start */\n"),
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

describe("refuses", () => {
  test("nothing, in a contract with everything in place", () => {
    expect(accused(slots)).toEqual([]);
  });
  test.each(Object.entries(refused))("%s", (rule, files) => {
    const rules = new Set(accused(files).map((accusation) => accusation.split(" ").at(-1)));
    expect([...rules]).toEqual([rule]);
  });
});

describe("bypasses", () => {
  test("a text, a template or a regular expression that looks like one passes", () => {
    const text = `
export const texts = ["// @ts-ignore", '/* v8 ignore start */', "declare module"];
export const template = \`// eslint-disable \${texts[0]} /* jscpd:ignore-start */\`;
export const expression = /\\/\\/ oxlint-disable /;
`;
    expect(accused(domain(text))).toEqual([]);
  });

  test("after a text with a comment inside, a real comment is still seen", () => {
    const text = 'export const url = "https://a.example"; // @ts-ignore\n';
    expect(accused(domain(text))).toEqual([
      "packages/steering/src/domain/one.ts bypass/typescript-comment",
    ]);
  });

  test("a rule that is not of a boundary is turned off in one line, with a reason", () => {
    const text = `
// oxlint-disable-next-line eslint/complexity, eslint(no-bitwise) -- one branch for each state
export const one = 1;
export const two = 2; // oxlint-disable-line eslint/no-magic-numbers -- the protocol says so
/* v8 ignore next */
if (one === two) throw new Error("never");
`;
    expect(accused(domain(text))).toEqual([]);
  });

  test("import() takes a text in quotes, except in the tools", () => {
    const text = (path: string) => `export const loaded = await import(${path});\n`;
    expect(accused(domain(text('"./two.ts"')))).toEqual([]);
    for (const path of ["`./two.ts`", "name", '"./two" + ".ts"']) {
      const refused = ["packages/steering/src/domain/one.ts bypass/import-without-quotes"];
      expect(accused(domain(text(path)))).toEqual(refused);
    }
    expect(accused({ "scripts/person/one.ts": text("name") })).toEqual([]);
  });
});

describe("parts and dependencies", () => {
  test("each form that a part may have passes", () => {
    const files = {
      ...part("assembly", ["@factory/dashboard"]),
      "packages/assembly/src/factory.mjs": "",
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
    expect(accused(files)).toEqual([]);
  });

  test("a name that every object has is not a part", () => {
    expect(accused({ "packages/constructor/src/a.ts": "" })).toEqual([
      "packages/constructor parts/unknown-folder",
    ]);
  });

  test("each wrong dependency has its accusation", () => {
    const others = ["resources", "engineering", "steering", "payments"];
    const files = part("engineering", ["zod", ...others.map((name) => `@factory/${name}`)]);
    const file = "packages/engineering/package.json";
    expect(accused(files)).toEqual([
      `${file} dependencies/position`,
      `${file} dependencies/position`,
      `${file} dependencies/unknown-part`,
    ]);
  });

  test("a library only for development does not go in the Release", () => {
    const files = {
      ...part("shared", [], { devDependencies: { graphql: "1.0.0", "@octokit/a": "1.0.0" } }),
      "packages/shared/src/log/index.ts":
        'import "graphql";\nexport const load = () => import("@octokit/a/b");\n',
      "packages/shared/test/log/log.test.ts": 'import "graphql";\n',
    };
    const refused = "packages/shared/src/log/index.ts dependencies/undeclared-library";
    expect(accused(files)).toEqual([refused, refused]);
  });

  test("a tool with tests is a package that runs them", () => {
    const manifest = "scripts/person/package.json";
    const file = "scripts/person/one.test.ts";
    expect(accused({ [manifest]: json({ scripts }), [file]: "" })).toEqual([]);
    const refused = [`${file} dependencies/forgotten-test`];
    expect(accused({ [manifest]: json({}), [file]: "" })).toEqual(refused);
    expect(accused({ [file]: "" })).toEqual(refused);
    expect(accused({ "acceptance/one.test.ts": "" })).toEqual([
      "acceptance/one.test.ts dependencies/forgotten-test",
    ]);
    // It is not in the `workspaces` of the root.
    const outside = "test/e2e/one.test.ts";
    expect(accused({ "test/e2e/package.json": json({ scripts }), [outside]: "" })).toEqual([
      `${outside} dependencies/forgotten-test`,
    ]);
  });

  test("a test with another ending would not run", () => {
    const [spec, module] = ["packages/steering/test/one.spec.ts", "scripts/person/one.test.mts"];
    const manifest = { "scripts/person/package.json": json({ scripts }) };
    expect(accused({ ...part("steering"), ...manifest, [spec]: "", [module]: "" })).toEqual([
      `${spec} dependencies/forgotten-test`,
      `${module} dependencies/forgotten-test`,
    ]);
  });
});

describe("contracts", () => {
  const contract = (text: string) => ({
    ...part("definition"),
    "packages/definition/src/api/types.ts": text,
  });

  test("types, comments and imports of types pass", () => {
    const text = `/** A comment. */
import type { Version } from "./version.ts";
export type { Version };
export interface Candidate {
  readonly version: Version;
}
`;
    expect(accused(contract(text))).toEqual([]);
  });

  test("a function that receives a function that returns a promise only lacks its cases", () => {
    const text = `export type Binding = {
  whileApplied<T>(work: (applied: string) => Promise<T>): Promise<{ kind: "done"; result: T }>;
};
`;
    expect(accused(contract(text))).toEqual([
      "packages/definition/src/api/types.ts cases/function-in-types",
    ]);
  });
});

describe("cases", () => {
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

  test("the cases use their own subject and the common types", () => {
    const cases = "packages/resources/api-test/slot-changes.ts";
    const withImports = (...paths: readonly string[]) => ({
      ...inverted,
      [cases]: `${paths.map((path) => `import type {} from "${path}";\n`).join("")}${inverted[cases]}`,
    });
    const own = ["../src/api/slot-changes.ts", "../src/api/types.ts"];
    expect(accused(withImports(...own))).toEqual([]);
    const refused = [`${cases} cases/other-contract`];
    expect(accused(withImports(...own, "../src/api/images.ts"))).toEqual(refused);
    const exported = `export type * from "../src/api/images.ts";\n${inverted[cases]}`;
    expect(accused({ ...inverted, [cases]: exported })).toEqual(refused);
  });

  const real = "slotChangesCases('real', setup);\n";

  test("who imports an inverted contract in `src/` runs the real one, except the assembly", () => {
    const files = {
      ...execution,
      "packages/execution/test/e2e/a.test.ts": real,
      ...part("engineering", ["@factory/resources"]),
      "packages/engineering/src/module.ts": implementation,
      ...part("steering", ["@factory/resources"]),
      "packages/steering/test/doubles/changes.ts": implementation,
      "packages/assembly/src/program.ts": implementation,
    };
    expect(
      accused(files).filter((accusation) => !accusation.startsWith("packages/assembly parts/")),
    ).toEqual(["packages/engineering/test cases/not-run-with-real"]);
  });

  test("a call in a comment or outside a test file does not count", () => {
    const files = {
      ...execution,
      "packages/execution/test/e2e/a.test.ts": `// ${real}`,
      "packages/execution/test/e2e/support.ts": real,
    };
    expect(accused(files)).toEqual(["packages/execution/test cases/not-run-with-real"]);
  });
});
