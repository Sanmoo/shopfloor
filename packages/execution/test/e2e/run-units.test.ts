import { runUnitsContractTests, runUnitsStandIn } from "../../api-test/run-units.ts";
import { executionFor } from "./execution.ts";

runUnitsContractTests("stand-in", async () => {
  const units = runUnitsStandIn();
  return {
    open: async () => units,
    // It never asks.
    stop: async () => {},
    endOf: async (unit) => units.ended.get(unit),
  };
});

runUnitsContractTests("real", async (t) => {
  const { database, stop, restart } = await executionFor(t);
  return {
    open: async () => (await restart()).runUnits,
    stop,
    async endOf(unit) {
      const row = database.read.one("SELECT ended_at FROM units WHERE unit = ?", unit);
      return row && String(row["ended_at"]);
    },
  };
});
