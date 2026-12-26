import { openDatabase } from "../../../shared/sqlite/index.ts";
import { slotsCases, slotsStandIn } from "../../api-test/slots.ts";
import { createResources } from "../../module.ts";

await slotsCases("stand-in", async () => slotsStandIn(1));
await slotsCases("real", async () => createResources(openDatabase(":memory:"), 1).slots);
