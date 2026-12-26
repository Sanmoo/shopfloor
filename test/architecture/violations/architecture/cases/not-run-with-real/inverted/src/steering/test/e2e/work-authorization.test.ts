import { slotsStandIn } from "../../../resources/api-test/slots.ts";
import { createSteering } from "../../module.ts";

export const { workAuthorization } = createSteering(slotsStandIn(1));
