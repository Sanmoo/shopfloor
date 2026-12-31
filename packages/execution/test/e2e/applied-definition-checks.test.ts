import { sampleDefinition } from "@factory/definition/api-test/definition-content";
import { expect, test } from "vitest";
import { release } from "../../src/adapters/agent-process/space.ts";
import { executionFor } from "./execution.ts";

const definition = sampleDefinition();

test("the module looks at the version applied now, and names the folder of the Release in use", async (t) => {
  const adapters = { hasClaudeCode: () => false };
  const { definitionContent, module } = await executionFor(t, undefined, adapters);
  expect(await module().appliedDefinitionChecks()).toEqual([]);
  definitionContent.keep(definition);
  definitionContent.apply(definition.version);
  expect(await module().appliedDefinitionChecks()).toEqual([
    `O Claude Code não está instalado nesta Release, e a Definição aplicada usa ele. Rode \`npm ci --omit=dev\` em \`${release}\`.`,
  ]);
});
