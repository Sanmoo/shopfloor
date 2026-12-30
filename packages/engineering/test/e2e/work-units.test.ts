import { sampleDefinition } from "@factory/definition/api-test/definition-content";
import type { DefinitionVersion, Target } from "@factory/definition/api/types";
import { workUnitsContractTests, workUnitsStandIn } from "../../api-test/work-units.ts";
import { engineeringFor } from "./engineering.ts";

workUnitsContractTests("stand-in", async () => {
  const units = workUnitsStandIn();
  // What is applied does not reach it.
  return { ...units, open: async () => units, apply: () => {} };
});

workUnitsContractTests("real", async (t) => {
  const { database, definitionContent, restart } = await engineeringFor(t);
  const { shop } = sampleDefinition().targets;
  return {
    open: async () => (await restart()).workUnits,
    define(version, targets) {
      const whole = Object.entries(targets).map(([name, target]): [string, Target] => [
        name,
        { ...shop!, ...target },
      ]);
      definitionContent.keep(
        sampleDefinition({
          version: version as DefinitionVersion,
          targets: Object.fromEntries(whole),
        }),
      );
    },
    apply: (version) => definitionContent.apply(version as DefinitionVersion),
    damage: (version) => definitionContent.damage(version as DefinitionVersion),
    repair: (version) => definitionContent.repair(version as DefinitionVersion),
    endOf(unit) {
      const row = database.read.one("SELECT ended_at FROM changes WHERE id = ?", unit);
      return row!["ended_at"] as string | null;
    },
  };
});
