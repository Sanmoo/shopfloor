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
  };
});

operatingConditionContractTests("real", async (t) => {
  const { module, restart } = await administrationFor(t);
  return {
    open: async (mode) => (await restart(mode)).operatingCondition,
    stop: async () => module().stopRequested(),
  };
});
