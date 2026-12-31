import { safeStopContractTests } from "@factory/administration/api-test/safe-stop";
import { assert } from "vitest";
import { agentMachine, diskFiles } from "../doubles/agent-machine.ts";
import { working } from "../invocation.ts";
import { startedExecutionFor } from "./execution.ts";

safeStopContractTests("real", async (t) => {
  const execution = await startedExecutionFor(t, ({ directory }) =>
    agentMachine(() => [], { files: diskFiles, directory }).agents(),
  );
  const { runs, module, stop, restart, damage, recorded } = execution;
  const begin = async () => runs.update("r1", (run) => working(run));
  return {
    open: async () => (await restart()).safeStop,
    begin,
    async end() {
      await stop();
      await module().installationChanges.changed();
      module().start();
      await recorded(() => assert.isNotNull(runs.find("r1")!.invocations[0]!.goneAt));
    },
    async cannotRead() {
      await begin();
      damage("r1");
    },
  };
});
