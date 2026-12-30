import { resourceChangesContractTests } from "@factory/resources/api-test/resource-changes";
import { working } from "../invocation.ts";
import { startedExecutionFor } from "./execution.ts";

resourceChangesContractTests("real", async (t) => {
  const { runs, sandboxSituation, restart } = await startedExecutionFor(t);
  runs.update("r1", (run) => working(run));
  sandboxSituation.situations.set("sb1", { kind: "alive" });
  return {
    open: async () => (await restart()).resourceChanges,
    owner: { type: "work", unit: "u1" },
    cease: () => void sandboxSituation.situations.set("sb1", { kind: "ceased" }),
    recorded: () =>
      ["r1", "r2"].filter((run) => {
        const { sandbox, invocations } = runs.find(run)!;
        return sandbox?.isLost && invocations[0]!.end?.cause === "sandbox-lost";
      }).length,
  };
});
