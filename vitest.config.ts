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
      exclude: ["src/{api,contract-cases,controlled-clock,provider-double}/**"],
      reporter: ["text"],
      thresholds: { 100: true },
    },
  },
});
