import { assert } from "vitest";
import {
  operatingConditionContractTests,
  operatingConditionStandIn,
} from "../../api-test/operating-condition.ts";
import { administrationFor } from "./administration.ts";

operatingConditionContractTests("stand-in", async () => {
  const condition = operatingConditionStandIn();
  return {
    open: async () => {
      condition.isStopping = false;
      return condition;
    },
    stop: async () => void (condition.isStopping = true),
    // It is still stopping.
    confirm: async () => {},
  };
});

operatingConditionContractTests("real", async (t) => {
  const { clock, module, exits, restart } = await administrationFor(t);
  return {
    open: async (mode) => (await restart(mode)).operatingCondition,
    stop: async () => module().stopRequested(),
    async confirm() {
      module().start();
      await clock.advance(2000);
      assert.lengthOf(exits, 1);
    },
  };
});
