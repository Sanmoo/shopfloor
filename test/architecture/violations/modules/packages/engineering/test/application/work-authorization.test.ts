import {
  workAuthorizationCases,
  workAuthorizationStandIn,
} from "../../api-test/work-authorization.ts";

workAuthorizationCases("stand-in", async () => workAuthorizationStandIn());
