import { assert, describe } from "vitest";
import { runControlContractTests, runControlStandIn } from "../../api-test/run-control.ts";
import { working } from "../invocation.ts";
import { executionFor, startedExecutionFor } from "./execution.ts";

runControlContractTests("stand-in", async () => {
  const control = runControlStandIn();
  return {
    open: async () => {
      control.isStopping = false;
      return control;
    },
    stop: async () => void (control.isStopping = true),
    levelOf: async (run) => control.levels.get(run) ?? { version: 0, level: "free" },
    agents: null,
  };
});

runControlContractTests("real", async (t) => {
  const { records, stop, restart } = await executionFor(t);
  return {
    open: async () => (await restart()).runControl,
    stop,
    levelOf: async (run) => records.earlyLevel(run),
    agents: null,
  };
});

describe("over runs that already started", () => {
  runControlContractTests("real", async (t) => {
    const { records, runs, stop, restart } = await startedExecutionFor(t);
    return {
      open: async () => (await restart()).runControl,
      stop,
      async levelOf(run) {
        assert.equal(records.earlyLevel(run).version, 0);
        return runs.find(run)!.level;
      },
      agents: {
        begin: async (run) => runs.update(run, (current) => working(current)),
        hasToEnd: async (run) => runs.find(run)!.invocations[0]!.end !== null,
      },
    };
  });
});
