import type { SandboxProvider } from "@factory/administration/api/sandbox-providers";
import { configurationHoldStandIn } from "@factory/administration/api-test/configuration-hold";
import { epochStandIn } from "@factory/administration/api-test/epoch";
import { operatingConditionStandIn } from "@factory/administration/api-test/operating-condition";
import { reservedReferencesStandIn } from "@factory/administration/api-test/reserved-references";
import { sandboxProvidersStandIn } from "@factory/administration/api-test/sandbox-providers";
import { definitionContentStandIn } from "@factory/definition/api-test/definition-content";
import { resourceChangesStandIn } from "../api-test/resource-changes.ts";
import { slotChangesStandIn } from "../api-test/slot-changes.ts";

export const lizard = (name: string, capacity: number): SandboxProvider => ({
  name,
  type: "lizard",
  capacity,
  key: "lizard-key",
  project: "prj_123",
  region: "us-east-1",
  size: "small",
});

/** What the assembly hands over of the other modules. The Configuration has one provider, with one slot. */
export function neighborsOf() {
  const sandboxProviders = sandboxProvidersStandIn();
  sandboxProviders.values = { providers: [lizard("main", 1)] };
  const reservedReferences = reservedReferencesStandIn();
  reservedReferences.values = { references: ["lizard-key"] };
  return {
    configurationHold: configurationHoldStandIn(),
    operatingCondition: operatingConditionStandIn(),
    sandboxProviders,
    reservedReferences,
    epoch: epochStandIn(),
    definitionContent: definitionContentStandIn(),
    slotChanges: slotChangesStandIn(),
    resourceChanges: { execution: resourceChangesStandIn(), engineering: resourceChangesStandIn() },
  };
}
