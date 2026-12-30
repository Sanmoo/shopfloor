import { sampleDefinition } from "@factory/definition/api-test/definition-content";
import type { StartRequest } from "../src/api/work-runs.ts";

/** What a run asks for, of `sampleDefinition()`. */
export const requestOf = (run: string, unit: string): StartRequest => ({
  run,
  unit,
  definition: sampleDefinition().version,
  process: "standard",
  targets: [{ repository: "acme/shop", name: "shop" }],
  reserve: { minutes: 180, costMicroUsd: 20_000_000 },
  allowedDestinations: [],
  allocation: null,
  files: [],
});
