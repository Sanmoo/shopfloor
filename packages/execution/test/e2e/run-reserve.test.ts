import { assert, describe } from "vitest";
import { runReserveContractTests, runReserveStandIn } from "../../api-test/run-reserve.ts";
import { executionFor, startedExecutionFor } from "./execution.ts";

runReserveContractTests("stand-in", async () => {
  const reserve = runReserveStandIn();
  return {
    open: async () => {
      reserve.isStopping = false;
      return reserve;
    },
    stop: async () => void (reserve.isStopping = true),
    reserveOf: async (run) => reserve.reserves.get(run),
  };
});

runReserveContractTests("real", async (t) => {
  const { records, stop, restart } = await executionFor(t);
  return {
    open: async () => (await restart()).runReserve,
    stop,
    reserveOf: async (run) => records.earlyReserve(run),
  };
});

describe("over runs that already started", () => {
  runReserveContractTests("real", async (t) => {
    const { records, runs, stop, restart } = await startedExecutionFor(t);
    return {
      open: async () => (await restart()).runReserve,
      stop,
      async reserveOf(run) {
        assert.isUndefined(records.earlyReserve(run));
        return runs.find(run)!.reserve;
      },
    };
  });
});
