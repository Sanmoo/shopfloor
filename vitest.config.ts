import { existsSync, globSync, readFileSync } from "node:fs";
import { basename, dirname } from "node:path";
import { defineConfig } from "vitest/config";

// Each package runs its own tests, from its folder. The assembly has no coverage: the scenarios prove it.
const folder = process.cwd();
const isCovered = basename(dirname(folder)) === "packages" && basename(folder) !== "assembly";

// Who runs a `.feature` is the `.test.ts` with its name. Without its call, it would only look tested.
for (const feature of globSync("test/**/*.feature")) {
  const file = feature.replace(/feature$/, "test.ts");
  if (!existsSync(file) || !/^\s*scenarios\(/m.test(readFileSync(file, "utf8")))
    throw new Error(`${feature}: no .test.ts with its name calls \`scenarios(\``);
}

export default defineConfig({
  test: {
    include: ["**/*.test.ts"],
    allowOnly: false,
    testTimeout: 10_000,
    coverage: {
      enabled: isCovered,
      include: ["src/**/*.ts"],
      exclude: [
        "src/{contract-tests,controlled-clock,github-fake,scenarios}/**",
        // Only another process runs it, and the coverage does not see it there. It has one statement.
        "src/adapters/agent/main.ts",
      ],
      reporter: ["text"],
      thresholds: { 100: true },
    },
  },
});
