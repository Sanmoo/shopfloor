import { contractCases } from "@factory/shared/contract-cases";
import type { WorkAuthorization } from "../src/api/work-authorization.ts";

export const workAuthorizationCases = contractCases<WorkAuthorization, WorkAuthorization>(
  "work-authorization",
  "inverted",
  { check: { authorized: { "a work that runs": (contract) => contract.check({ work: "w1" }) } } },
);

export function workAuthorizationStandIn(): WorkAuthorization {
  return { check: async () => ({ kind: "authorized" }) };
}
