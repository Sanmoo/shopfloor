import { vi } from "vitest";
import {
  administrationFailuresContractTests,
  administrationFailuresStandIn,
} from "../../api-test/administration-failures.ts";
import { administrationFor } from "./administration.ts";

administrationFailuresContractTests("stand-in", async () => {
  const failures = administrationFailuresStandIn();
  const failure = {
    object: "changes/execution",
    operation: "announce",
    times: 1,
    firstAt: "2026-12-24T10:00:00.000Z",
    nextAt: "2026-12-24T10:00:01.000Z",
    message: "Error: broken",
    exhausted: false,
  };
  return {
    failures,
    fail: async () => void (failures.kept = [failure]),
    advance: async () => void (failures.kept = []),
  };
});

administrationFailuresContractTests("real", async (t) => {
  const { clock, changes, module } = await administrationFor(t);
  module().start();
  return {
    failures: module().administrationFailures,
    async fail() {
      vi.spyOn(changes.execution, "changed").mockRejectedValueOnce(new Error("broken"));
      module().stopRequested();
      await clock.advance(0);
    },
    advance: () => clock.advance(1000),
  };
});
