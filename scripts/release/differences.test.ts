import { expect, test } from "vitest";
import { contents, type Lockfile } from "./contents.ts";
import { differences } from "./differences.ts";

const files = [
  ".npmrc",
  "AGENTS.md",
  "LICENSE",
  "package-lock.json",
  "package.json",
  "packages/cli/package.json",
  "packages/cli/src/line.ts",
  "packages/cli/test/line.test.ts",
  "packages/resources/package.json",
  "packages/resources/src/adapters/sandbox-link.ts",
  "packages/resources/src/adapters/sandbox-program/contract.json",
  "packages/resources/src/adapters/sandbox-program/main.go",
  "packages/shared/package.json",
  "packages/shared/src/clock/index.ts",
  "packages/shared/src/contract-tests/index.ts",
  "packages/shared/src/controlled-clock/index.ts",
  "packages/shared/src/github-fake/index.ts",
  "packages/shared/src/scenarios/index.ts",
  "scripts/person/package.json",
];

const lockfile: Lockfile = {
  packages: {
    "": { version: "0.0.0" },
    "node_modules/@factory/shared": {},
    "node_modules/@scope/schema": {
      version: "4.0.0",
      dependencies: { deep: "^3.0.0" },
      peerDependencies: { text: "^2.0.0", "optional-and-absent": "*" },
    },
    "node_modules/@scope/schema/node_modules/text": { version: "2.0.0" },
    "node_modules/deep": { version: "3.0.0" },
    "node_modules/of-a-script": { version: "1.0.0" },
    "node_modules/text": { version: "1.0.0" },
    "node_modules/vitest": { version: "5.0.0" },
    "packages/cli": {
      version: "0.0.0",
      dependencies: { "@factory/shared": "*", "@scope/schema": "4.0.0" },
    },
    "packages/resources": { version: "0.0.0" },
    "packages/shared": { version: "0.0.0" },
    "scripts/person": { version: "0.0.0", dependencies: { "of-a-script": "1.0.0" } },
  },
};

const code = "yT2Aywgbo6BAuqiw-iztiw";
const program = "sandbox-program/linux-amd64/factory-sandbox";
const schema = `node_modules/.store/@scope/schema@4.0.0-${code}/node_modules`;
const right = [
  ".npmrc",
  "LICENSE",
  "factory.mjs",
  "node_modules/.package-lock.json",
  `${schema}/@scope/schema/package.json`,
  `${schema}/deep`,
  `${schema}/text`,
  `node_modules/.store/deep@3.0.0-${code}/node_modules/deep/package.json`,
  `node_modules/.store/text@2.0.0-${code}/node_modules/text/package.json`,
  "package-lock.json",
  "package.json",
  "packages/cli/",
  "packages/cli/node_modules/.bin/schema",
  "packages/cli/node_modules/@factory/shared",
  "packages/cli/node_modules/@scope/schema",
  "packages/cli/package.json",
  "packages/cli/src/line.ts",
  "packages/resources/package.json",
  "packages/resources/src/adapters/sandbox-link.ts",
  "packages/resources/src/adapters/sandbox-program/contract.json",
  "packages/shared/package.json",
  "packages/shared/src/clock/index.ts",
  "release.json",
  program,
].map((path) => `releases/0.1.0/${path}`);

const compare = (paths: readonly string[], packagesLeftOut: readonly string[] = []) =>
  differences({ paths, version: "0.1.0" }, { files, lockfile }, { ...contents, packagesLeftOut });

test("what the list says, and nothing more, is right", () => {
  expect(compare(right)).toEqual({ missing: [], extra: [] });
});

test.for([
  ["the program of the sandbox", program, program],
  ["a package", `node_modules/.store/text@2.0.0-${code}/`, "text@2.0.0"],
] as const)("without %s, it says what is missing", ([, start, missing]) => {
  const paths = right.filter((path) => !path.startsWith(`releases/0.1.0/${start}`));
  expect(compare(paths)).toEqual({ missing: [missing], extra: [] });
});

test.for([
  ["the controlled clock", "packages/shared/src/controlled-clock/index.ts"],
  ["a test", "packages/cli/test/line.test.ts"],
  ["a package that is not in the store", "node_modules/vitest/package.json"],
])("with %s, it says what is extra", ([, path]) => {
  expect(compare([...right, `releases/0.1.0/${path}`])).toEqual({ missing: [], extra: [path] });
});

test.for(["vitest@5.0.0", "of-a-script@1.0.0", "text@1.0.0"])(
  "with %s, which no part needs in production, it says what is extra",
  (id) => {
    const path = `releases/0.1.0/node_modules/.store/${id}-${code}/node_modules/a/package.json`;
    expect(compare([...right, path])).toEqual({ missing: [], extra: [id] });
  },
);

test("outside the folder of the version, everything is extra", () => {
  expect(compare([...right, "LICENSE"])).toEqual({ missing: [], extra: ["../../LICENSE"] });
});

test("a package that is left out is extra, and what it needs goes in", () => {
  const leftOut = ["@scope/sch*"];
  const without = right.filter((path) => !path.includes("/.store/@scope/schema@"));
  expect(compare(without, leftOut)).toEqual({ missing: [], extra: [] });
  expect(compare(right, leftOut)).toEqual({ missing: [], extra: ["@scope/schema@4.0.0"] });
});
