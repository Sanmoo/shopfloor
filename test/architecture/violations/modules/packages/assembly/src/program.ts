import { createResources } from "@factory/resources/module";
import { createSteering } from "@factory/steering/module";

export const createProgram = (limit: number) => createSteering(createResources(limit).slots);
