import { slotsCases } from "../../api-test/slots.ts";
import { createResources } from "../../src/module.ts";

slotsCases("real", async () => createResources(1).slots);
