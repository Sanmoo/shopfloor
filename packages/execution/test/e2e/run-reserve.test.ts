import { runReserveContractTests, runReserveStandIn } from "../../api-test/run-reserve.ts";
import { executionFor } from "./execution.ts";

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
