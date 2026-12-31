import {
  definitionContentStandIn,
  sampleDefinition,
} from "@factory/definition/api-test/definition-content";
import { modelQueueStandIn } from "@factory/definition/api-test/model-queue";
import type { Named, Profile } from "@factory/definition/api/types";
import { expect, test } from "vitest";
import { createAppliedDefinitionChecks } from "../../src/application/applied-definition-checks.ts";
import { profile } from "../offer.ts";

const missing =
  "O Claude Code não está instalado nesta Release, e a Definição aplicada usa ele. Rode `npm ci --omit=dev` em `/factory/releases/0.1.0`.";
const other: Profile = { ...profile, name: "other", provider: "mistral" };

/** `builder` calls `spec-reviewer`, and nobody calls `spare`. */
const sample = sampleDefinition();
const { builder, "spec-reviewer": reviewer } = sample.agents;
const definition = sampleDefinition({
  agents: { builder: builder!, "spec-reviewer": reviewer!, spare: reviewer! },
});
const everyone = { builder: [profile], "spec-reviewer": [profile], spare: [profile] };

/** What the start hears with this Definition applied. `queues`: as in the stand-in. */
function checksWith(
  queues: Named<readonly Profile[]> | null,
  { isApplied = true, hasClaudeCode = false } = {},
) {
  const definitionContent = definitionContentStandIn();
  definitionContent.keep(definition);
  if (isApplied) definitionContent.apply(definition.version);
  const modelQueue = modelQueueStandIn();
  modelQueue.queues = queues;
  const checks = createAppliedDefinitionChecks({
    definitionContent,
    modelQueue,
    hasClaudeCode: () => hasClaudeCode,
    release: "/factory/releases/0.1.0",
  });
  return { checks, definitionContent };
}

test("without Claude Code, an applied Definition that uses it is told once, with the command", async () => {
  expect(await checksWith(everyone).checks()).toEqual([missing]);
});

test.each<[string, Named<readonly Profile[]>]>([
  ["the agent that only another one calls", { "spec-reviewer": [profile] }],
  ["a profile that is not the first of the queue", { spare: [other, profile] }],
])("it is enough that one uses it: %s", async (_, queues) => {
  const others = { builder: [other], "spec-reviewer": [other], spare: [other] };
  expect(await checksWith({ ...others, ...queues }).checks()).toEqual([missing]);
});

test("with Claude Code, or with every profile in another provider, nothing is missing", async () => {
  expect(await checksWith(everyone, { hasClaudeCode: true }).checks()).toEqual([]);
  const others = { builder: [other], "spec-reviewer": [other], spare: [other] };
  expect(await checksWith(others).checks()).toEqual([]);
});

test("without an applied Definition, nobody uses it, not even the one under validation", async () => {
  expect(await checksWith(everyone, { isApplied: false }).checks()).toEqual([]);
});

test("a copy that cannot be read does not say that Claude Code is missing", async () => {
  const { checks, definitionContent } = checksWith(everyone);
  definitionContent.damage(definition.version);
  expect(await checks()).toEqual([]);
  // The damage may be found between one reading and the next.
  definitionContent.applied = async () => ({ kind: "applied", version: definition.version });
  expect(await checks()).toEqual([]);
  expect(await checksWith(null).checks()).toEqual([]);
});
