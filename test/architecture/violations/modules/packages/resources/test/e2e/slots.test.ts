import { slotsCases, slotsStandIn } from "../../api-test/slots.ts";
import { createResources } from "../../src/module.ts";

slotsCases("stand-in", async () => slotsStandIn(1));
slotsCases("real", async () => createResources(1).slots);
