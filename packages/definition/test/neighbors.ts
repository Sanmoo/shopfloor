import { configurationHoldStandIn } from "@factory/administration/api-test/configuration-hold";
import { epochStandIn } from "@factory/administration/api-test/epoch";
import { operatingConditionStandIn } from "@factory/administration/api-test/operating-condition";
import { reservedReferencesStandIn } from "@factory/administration/api-test/reserved-references";
import { trustSourceStandIn } from "@factory/administration/api-test/trust-source";
import { candidateValidationStandIn } from "../api-test/candidate-validation.ts";
import { liveBindingsStandIn } from "../api-test/live-bindings.ts";

/** What the assembly hands over of the other modules. The Configuration in force has this source, and nobody refuses anything. */
export function neighborsOf(source: string) {
  const trustSource = trustSourceStandIn();
  trustSource.values = { revision: 1, source, branch: "trunk", apply: "explicit" };
  const reservedReferences = reservedReferencesStandIn();
  reservedReferences.values = { references: ["github-app.pem"] };
  return {
    epoch: epochStandIn(),
    configurationHold: configurationHoldStandIn(),
    operatingCondition: operatingConditionStandIn(),
    trustSource,
    reservedReferences,
    candidateValidation: {
      steering: candidateValidationStandIn(),
      resources: candidateValidationStandIn(),
      execution: candidateValidationStandIn(),
      engineering: candidateValidationStandIn(),
    },
    liveBindings: { steering: liveBindingsStandIn() },
  };
}
