import { contractCases } from "@factory/shared/contract-cases";
import type { RunEndings } from "../src/api/run-endings.ts";

export const runEndingsCases = contractCases<RunEndings, RunEndings>("run-endings", "inverted", {
  record: { recorded: { "the first time": (endings) => endings.record({ run: "E1" }) } },
});

export function runEndingsStandIn(): RunEndings {
  return { record: async () => ({ kind: "recorded" }) };
}
