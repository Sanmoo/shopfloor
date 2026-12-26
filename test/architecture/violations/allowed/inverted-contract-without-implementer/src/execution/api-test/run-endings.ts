import { contractCases } from "../../shared/contract-cases/index.ts";
import type { RunEndings } from "../api/run-endings.ts";

export const runEndingsCases = contractCases<RunEndings, RunEndings>("run-endings", "inverted", {
  record: { recorded: { "the first time": (endings) => endings.record({ run: "E1" }) } },
});

export function runEndingsStandIn(): RunEndings {
  return { record: async () => ({ kind: "recorded" }) };
}
