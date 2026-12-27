import { slotsStandIn } from "@factory/resources/api-test/slots";
import { createSteering } from "../../src/module.ts";

export const { workAuthorization } = createSteering(slotsStandIn(1));
