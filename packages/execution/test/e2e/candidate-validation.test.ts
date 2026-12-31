import { candidateValidationContractTests } from "@factory/definition/api-test/candidate-validation";
import { sampleDefinition } from "@factory/definition/api-test/definition-content";
import { expect, test, type TestContext } from "vitest";
import { release } from "../../src/adapters/agent-process/space.ts";
import { modelCatalog } from "../../src/adapters/pi/catalog.ts";
import type { Adapters } from "../../src/module.ts";
import { offerOf, profile } from "../offer.ts";
import { executionFor } from "./execution.ts";

const definition = sampleDefinition();
const { version: candidate } = definition;
const deadlineAt = "2026-12-30T10:01:50.000Z";

candidateValidationContractTests("real", async (t) => {
  const { clock, definitionContent, module } = await executionFor(t);
  definitionContent.keep(definition);
  return {
    validation: module().candidateValidation,
    deadlineAt,
    reachDeadline: () => clock.advance(110_000),
    fits: async () => ({ candidate, offer: offerOf(profile) }),
    breaks: async () => ({
      candidate,
      offer: offerOf(
        { ...profile, model: "claude-later-9" },
        { ...profile, name: "second", reasoning: "off" },
      ),
    }),
    async cannotRead() {
      definitionContent.damage(candidate);
      return { candidate, offer: offerOf(profile) };
    },
  };
});

/** What the module says when every agent has one profile: without another, the one of the Definition that goes in the Release. */
async function answerIn(t: TestContext, adapters?: Partial<Adapters>, used = profile) {
  const { definitionContent, module } = await executionFor(t, undefined, adapters);
  definitionContent.keep(definition);
  const offer = offerOf(used);
  return await module().candidateValidation.validate({ candidate, offer, deadlineAt });
}

test("the model of the Definition that goes in the Release has neither an error nor a warning", async (t) => {
  expect(await answerIn(t)).toEqual({ kind: "compatible", findings: [] });
});

test("without Claude Code, the module opens, and the team reads in which folder to install it", async (t) => {
  const { findings } = await answerIn(t, { hasClaudeCode: () => false });
  expect(findings.map(({ fix }) => fix)).toEqual([
    `Pare a Factory, rode \`npm ci --omit=dev\` em \`${release}\` e confira de novo.`,
  ]);
});

test("a provider that is not the subscription does not need Claude Code", async (t) => {
  // This Release attends no other: the catalog is of a later one.
  const catalog: typeof modelCatalog = {
    supports: () => true,
    names: () => [],
    find: ({ model }) => modelCatalog.find({ provider: "claude-bridge", model }),
  };
  const adapters = { catalog, hasClaudeCode: () => false };
  const answer = await answerIn(t, adapters, { ...profile, provider: "openai" });
  expect(answer).toEqual({ kind: "compatible", findings: [] });
});

test("a model without a price is only a warning", async (t) => {
  // Every model of the real catalog has a price today.
  const find: typeof modelCatalog.find = (asked) => ({
    ...modelCatalog.find(asked)!,
    priced: false,
  });
  expect(await answerIn(t, { catalog: { ...modelCatalog, find } })).toEqual({
    kind: "compatible",
    findings: [
      {
        severity: "warning",
        code: "model-without-price",
        path: "profiles.main.model",
        message:
          "O modelo `claude-sonnet-5-6` não tem preço no catálogo. O custo dele aparece como desconhecido.",
        fix: "Nada a corrigir. O limite de tempo é o que protege.",
        affected: [],
      },
    ],
  });
});
