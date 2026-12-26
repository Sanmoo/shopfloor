import { openDatabase } from "../../../shared/sqlite/index.ts";
import { slotsCases, slotsStandIn } from "../../api-test/slots.ts";
import { createResources } from "../../module.ts";

await slotsCases("stand-in", slotsStandIn);
await slotsCases("real", (limit) => createResources(openDatabase(":memory:"), limit).slots);
