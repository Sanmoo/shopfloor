import { basename, dirname } from "node:path";
import { defineConfig } from "vitest/config";

// Each package runs its own tests, from its folder. The assembly has no coverage: the scenarios prove it.
const folder = process.cwd();
const isCovered = basename(dirname(folder)) === "packages" && basename(folder) !== "assembly";

export default defineConfig({
  test: {
    include: ["**/*.test.ts"],
    allowOnly: false,
    testTimeout: 10_000,
    coverage: {
      enabled: isCovered,
      include: ["src/**/*.ts"],
      exclude: [
        "src/{contract-tests,controlled-clock,github-fake}/**",
        // Only another process runs it, and the coverage does not see it there. It has one statement.
        "src/adapters/agent/main.ts",
      ],
      reporter: ["text"],
      thresholds: { 100: true },
    },
  },
});
