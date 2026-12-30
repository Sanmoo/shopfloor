import { controlledClock } from "@factory/shared/controlled-clock";
import {
  candidateValidationContractTests,
  candidateValidationStandIn,
} from "../../api-test/candidate-validation.ts";
import type { Finding } from "../../src/api/types.ts";

const finding = (
  severity: Finding["severity"],
  code: Finding["code"],
  path: string | null,
): Finding => ({
  severity,
  code,
  path,
  message: "Não serve.",
  fix: "Troque.",
  affected: [],
});

candidateValidationContractTests("stand-in", async () => {
  const validation = candidateValidationStandIn();
  const clock = controlledClock("2026-12-26T10:00:00.000Z");
  const seconds = 110;
  const candidate = {
    candidate: `acme/factory-definition@${"1".repeat(40)}`,
    offer: { profiles: {}, queues: {} },
  } as const;
  return {
    validation,
    deadlineAt: "2026-12-26T10:01:50.000Z",
    reachDeadline: () => clock.advance(seconds * 1_000),
    fits: async () => candidate,
    async breaks() {
      const paths = ["targets.shop.base", "targets.api.base"];
      const findings = paths.map((path) => finding("error", "target-not-usable", path));
      validation.answerTo = () => ({ kind: "incompatible", findings });
      return candidate;
    },
    async cannotRead() {
      validation.answerTo = async () => {
        await clock.sleep(seconds * 1_000);
        return { kind: "inconclusive", findings: [finding("inconclusive", "not-read", null)] };
      };
      return candidate;
    },
  };
});
