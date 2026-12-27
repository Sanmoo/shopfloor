import { globSync, readFileSync } from "node:fs";
import { expect, test } from "vitest";

const root = `${import.meta.dirname}/../..`;

// Turborepo skips a package that lacks the script of a task, and approves.
test("every part has the scripts that validate it", () => {
  const parts = globSync("packages/*/src", { cwd: root }).map((folder) => `${folder}/..`);
  const found = parts.map((part) => {
    const manifest = JSON.parse(readFileSync(`${root}/${part}/package.json`, "utf8"));
    return { part, scripts: manifest.scripts };
  });
  const scripts = expect.objectContaining({
    types: "tsc -p . --pretty false",
    test: "vitest run --config ../../vitest.config.ts",
    duplication: "jscpd --threshold 3 src",
  });
  expect(found).toEqual(parts.map((part) => ({ part, scripts })));
});
