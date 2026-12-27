import { workAuthorizationCases } from "@factory/engineering/api-test/work-authorization";
import { slotsStandIn } from "@factory/resources/api-test/slots";
import { createSteering } from "../../src/module.ts";

workAuthorizationCases("real", async () => createSteering(slotsStandIn(1)).workAuthorization);
