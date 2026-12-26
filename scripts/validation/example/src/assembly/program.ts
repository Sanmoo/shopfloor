import { createAdministration } from "../administration/module.ts";
import { createDefinition } from "../definition/module.ts";
import { createEngineering } from "../engineering/module.ts";
import { createExecution } from "../execution/module.ts";
import { createExperimentation } from "../experimentation/module.ts";
import { createResources } from "../resources/module.ts";
import { createRetrospective } from "../retrospective/module.ts";
import { openDatabase } from "../shared/sqlite/index.ts";
import { createSteering } from "../steering/module.ts";

export function createProgram(slotLimit: number) {
  const database = () => openDatabase(":memory:");
  const { slots } = createResources(database(), slotLimit);
  return {
    administration: createAdministration(database()),
    definition: createDefinition(database()),
    execution: createExecution(database()),
    engineering: createEngineering(database()),
    steering: createSteering(database(), slots),
    retrospective: createRetrospective(database()),
    experimentation: createExperimentation(database()),
  };
}
