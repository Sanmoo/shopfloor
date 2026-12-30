import { installationChangesContractTests } from "@factory/administration/api-test/installation-changes";
import { working } from "../invocation.ts";
import { startedExecutionFor } from "./execution.ts";

installationChangesContractTests("real", async (t) => {
  const { runs, stop, restart } = await startedExecutionFor(t);
  runs.update("r1", (run) => working(run));
  let isStopping = false;
  return {
    async open() {
      const { installationChanges } = await restart();
      if (isStopping) await stop();
      return installationChanges;
    },
    owing: {
      async change() {
        isStopping = true;
        await stop();
      },
      owed: async () => runs.find("r1")!.invocations.flatMap(({ end }) => end ?? []),
    },
  };
});
