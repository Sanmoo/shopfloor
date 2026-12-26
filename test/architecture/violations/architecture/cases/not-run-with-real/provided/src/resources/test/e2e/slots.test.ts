import { slotsCases, slotsStandIn } from "../../api-test/slots.ts";

slotsCases("stand-in", async () => slotsStandIn(1));
