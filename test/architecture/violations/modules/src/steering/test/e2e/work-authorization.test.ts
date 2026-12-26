import { workAuthorizationCases } from "../../../engineering/api-test/work-authorization.ts";
import { slotsStandIn } from "../../../resources/api-test/slots.ts";
import { createSteering } from "../../module.ts";

workAuthorizationCases("real", async () => createSteering(slotsStandIn(1)).workAuthorization);
