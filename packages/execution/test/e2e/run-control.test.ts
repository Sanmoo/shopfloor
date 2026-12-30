import { runControlContractTests, runControlStandIn } from "../../api-test/run-control.ts";
import { executionFor } from "./execution.ts";

runControlContractTests("stand-in", async () => {
  const control = runControlStandIn();
  return {
    open: async () => {
      control.isStopping = false;
      return control;
    },
    stop: async () => void (control.isStopping = true),
    levelOf: async (run) => control.levels.get(run) ?? { version: 0, level: "free" },
  };
});

runControlContractTests("real", async (t) => {
  const { records, stop, restart } = await executionFor(t);
  return {
    open: async () => (await restart()).runControl,
    stop,
    levelOf: async (run) => records.earlyLevel(run),
  };
});
