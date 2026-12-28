import {
  configurationHoldContractTests,
  configurationHoldStandIn,
} from "../../api-test/configuration-hold.ts";
import { example } from "../domain/example.ts";
import { administrationFor } from "./administration.ts";

configurationHoldContractTests("stand-in", async () => {
  const hold = configurationHoldStandIn();
  let revisions = 0;
  return {
    hold,
    revise: () => hold.change(() => void (revisions += 1)),
    revisions: async () => revisions,
  };
});

configurationHoldContractTests("real", async (t) => {
  const { module, write, apply } = await administrationFor(t);
  await write(example);
  return {
    hold: module().configurationHold,
    revise: () => apply("ops"),
    revisions: async () => (await module().configurationView.view()).revision?.number ?? 0,
  };
});
