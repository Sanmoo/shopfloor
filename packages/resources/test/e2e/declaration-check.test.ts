import {
  declarationCheckContractTests,
  declarationCheckStandIn,
} from "../../api-test/declaration-check.ts";
import { declarationCheck } from "../../src/application/declaration-check.ts";

declarationCheckContractTests("stand-in", async () => declarationCheckStandIn());
declarationCheckContractTests("real", async () => declarationCheck);
