import {
  definitionContentStandIn,
  sampleDefinition,
} from "@factory/definition/api-test/definition-content";
import type { Finding, Offer } from "@factory/definition/api/types";
import { expect, test } from "vitest";
import { modelCatalog } from "../../src/adapters/pi/catalog.ts";
import { createCandidateValidation } from "../../src/application/candidate-validation.ts";
import { offerOf, profile } from "../offer.ts";

const sample = sampleDefinition();
const { version: candidate } = sample;

/** What Execution says of an offer, with the catalog of Pi. */
async function validate(
  offer: Offer,
  {
    definition = sample,
    isDamaged = false,
    hasClaudeCode = true,
  }: Partial<{
    definition: typeof sample;
    isDamaged: boolean;
    hasClaudeCode: boolean;
  }> = {},
) {
  const definitionContent = definitionContentStandIn();
  definitionContent.keep(definition);
  if (isDamaged) definitionContent.damage(candidate);
  const validation = createCandidateValidation({
    definitionContent,
    catalog: modelCatalog,
    hasClaudeCode: () => hasClaudeCode,
    release: "/factory/releases/0.1.0",
  });
  return await validation.validate({
    candidate,
    offer,
    deadlineAt: "2026-12-30T10:01:50.000Z",
  });
}

const finding = (
  code: Finding["code"],
  path: string | null,
  message: string,
  fix: string,
  severity: Finding["severity"] = "error",
): Finding => ({ severity, code, path, message, fix, affected: [] });

const unknownModel = finding(
  "unsupported-model",
  "profiles.main.model",
  "Esta Release não conhece o modelo `claude-sonet` no provider `claude-bridge`.",
  "Use um destes: `claude-fable-5`, `claude-fable-5-1`, `claude-fable-5-2`, `claude-haiku-4-5`, `claude-haiku-5-5`, `claude-opus-4-5`, `claude-opus-4-6`, `claude-opus-4-7`, `claude-opus-4-8`, `claude-opus-5`, `claude-opus-5-5`, `claude-opus-5-6`, `claude-sonnet-4-6`, `claude-sonnet-5`, `claude-sonnet-5-5`, `claude-sonnet-5-6`. Um modelo mais novo que esta Release pede uma Release nova da Factory.",
);
const withoutClaudeCode = finding(
  "claude-code-missing",
  "profiles.main.provider",
  "O perfil `main` usa o Claude Code, que não está instalado nesta Release.",
  "Pare a Factory, rode `npm ci --omit=dev` em `/factory/releases/0.1.0` e confira de novo.",
);
const unread = finding(
  "not-read",
  null,
  "A cópia guardada desta Definição não pode ser lida.",
  "Confira de novo.",
  "inconclusive",
);
const unsupported = (name: string, provider: string) =>
  finding(
    "unsupported-model",
    `profiles.${name}.provider`,
    `O provider \`${provider}\` não é atendido por esta Release.`,
    "Use `claude-bridge`.",
  );

test("a provider that this Release does not attend is refused, and only for that", async () => {
  const other = { ...profile, provider: "mistral", model: "any", reasoning: "any" };
  const findings = [unsupported("main", "mistral")];
  expect(await validate(offerOf(other))).toEqual({ kind: "incompatible", findings });
  // Claude Code is missing only for who uses it.
  expect(await validate(offerOf(other), { hasClaudeCode: false })).toEqual({
    kind: "incompatible",
    findings,
  });
});

test("a model that the catalog does not have is refused", async () => {
  expect(await validate(offerOf({ ...profile, model: "claude-sonet" }))).toEqual({
    kind: "incompatible",
    findings: [unknownModel],
  });
});

test("a level of reasoning that the model does not have is refused, with the ones that it has", async () => {
  expect(await validate(offerOf({ ...profile, reasoning: "minimal" }))).toEqual({
    kind: "incompatible",
    findings: [
      finding(
        "unsupported-model",
        "profiles.main.reasoning",
        "O modelo `claude-sonnet-5-6` não tem o nível de raciocínio `minimal`.",
        "Use um destes: `low`, `medium`, `high`, `xhigh`, `max`.",
      ),
    ],
  });
});

test("without Claude Code, a profile that uses it is refused, with everything else that is wrong", async () => {
  expect(await validate(offerOf(profile), { hasClaudeCode: false })).toEqual({
    kind: "incompatible",
    findings: [withoutClaudeCode],
  });
  const wrong = offerOf({ ...profile, model: "claude-sonet" });
  expect(await validate(wrong, { hasClaudeCode: false })).toEqual({
    kind: "incompatible",
    findings: [withoutClaudeCode, unknownModel],
  });
});

test("a profile that no agent uses is checked too", async () => {
  const unused = { ...profile, name: "spare", provider: "mistral" };
  expect(await validate(offerOf(profile, profile, [unused]))).toEqual({
    kind: "incompatible",
    findings: [unsupported("spare", "mistral")],
  });
});

const second = { ...profile, name: "second", credential: "other-login" };

const third = { ...profile, name: "third", credential: "third-login" };

test("an agent and who it calls use one login of the subscription", async () => {
  const { builder, "spec-reviewer": reviewer } = sample.agents;
  const delegates = ["same", "spec-reviewer", "last"];
  const definition = sampleDefinition({
    agents: {
      builder: { ...builder!, delegates },
      same: reviewer!,
      "spec-reviewer": reviewer!,
      last: reviewer!,
    },
  });
  const { profiles, queues } = offerOf(profile, second, [third]);
  const offer = { profiles, queues: { ...queues, same: [profile], last: [third] } };
  expect(await validate(offer, { definition })).toEqual({
    kind: "incompatible",
    findings: [
      finding(
        "several-subscription-logins",
        "agents/builder.delegates[1]",
        "O agente `builder` e os que ele chama usam logins diferentes da assinatura: `claude-login`, `other-login`, `third-login`.",
        "Use a mesma credencial nos perfis deles.",
      ),
    ],
  });
});

test("the login of who delegates counts too", async () => {
  const { findings } = await validate(offerOf(profile, second));
  expect(findings.map(({ code, path }) => [code, path])).toEqual([
    ["several-subscription-logins", "agents/builder.delegates[0]"],
  ]);
});

test("agents that do not call one another may use different logins", async () => {
  const { builder, "spec-reviewer": reviewer } = sample.agents;
  const definition = sampleDefinition({
    agents: { builder: { ...builder!, delegates: [] }, "spec-reviewer": reviewer! },
  });
  const answer = await validate(offerOf(profile, second), { definition });
  expect(answer).toEqual({ kind: "compatible", findings: [] });
});

test("the credential of another provider is not a login of the subscription", async () => {
  const other = { ...second, provider: "mistral" };
  expect(await validate(offerOf(profile, other))).toEqual({
    kind: "incompatible",
    findings: [unsupported("second", "mistral")],
  });
});

test("a damaged copy leaves only the logins without an answer", async () => {
  const isDamaged = true;
  expect(await validate(offerOf(profile), { isDamaged })).toEqual({
    kind: "inconclusive",
    findings: [unread],
  });
  expect(await validate(offerOf({ ...profile, model: "claude-sonet" }), { isDamaged })).toEqual({
    kind: "incompatible",
    findings: [unknownModel, unread],
  });
});
