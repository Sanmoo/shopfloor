import { epochContractTests, epochStandIn } from "../../api-test/epoch.ts";
import { administrationFor } from "./administration.ts";

epochContractTests("stand-in", async () => {
  const epoch = epochStandIn();
  return { open: async () => epoch };
});

epochContractTests("real", async (t) => {
  const { restart } = await administrationFor(t);
  return { open: async () => (await restart()).epoch };
});
