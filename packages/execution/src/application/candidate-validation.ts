import type { CandidateValidation } from "@factory/definition/api/candidate-validation";
import type { DefinitionContent } from "@factory/definition/api/definition-content";
import type { Agent, Finding, Offer, Profile } from "@factory/definition/api/types";
import { subscription, usesClaudeCode } from "../domain/claude-code.ts";
import type { ModelCatalog } from "./agent-port.ts";

const errorIn = (code: Finding["code"], path: string, message: string, fix: string): Finding => ({
  severity: "error",
  code,
  path,
  message,
  fix,
  affected: [],
});
const listed = (names: Iterable<string>) => Array.from(names, (name) => `\`${name}\``).join(", ");

const notRead: Finding = {
  severity: "inconclusive",
  code: "not-read",
  path: null,
  message: "A cópia guardada desta Definição não pode ser lida.",
  fix: "Confira de novo.",
  affected: [],
};

/** Whether this Release attends the models of a Definition. Everything is a local read: the deadline changes nothing. */
export function createCandidateValidation({
  definitionContent,
  catalog,
  hasClaudeCode,
  release,
}: {
  readonly definitionContent: DefinitionContent;
  readonly catalog: ModelCatalog;
  readonly hasClaudeCode: () => boolean;
  /** Where the team installs Claude Code. */
  readonly release: string;
}): CandidateValidation {
  function* problemsOf(profile: Profile): Iterable<Finding> {
    const { name, provider, model: id, reasoning } = profile;
    const path = `profiles.${name}`;
    if (!catalog.supports(provider)) {
      const message = `O provider \`${provider}\` não é atendido por esta Release.`;
      yield errorIn("unsupported-model", `${path}.provider`, message, `Use \`${subscription}\`.`);
      return;
    }
    if (usesClaudeCode(profile) && !hasClaudeCode())
      yield errorIn(
        "claude-code-missing",
        `${path}.provider`,
        `O perfil \`${name}\` usa o Claude Code, que não está instalado nesta Release.`,
        `Pare a Factory, rode \`npm ci --omit=dev\` em \`${release}\` e confira de novo.`,
      );
    const model = catalog.find({ provider, model: id });
    if (model === null) {
      yield errorIn(
        "unsupported-model",
        `${path}.model`,
        `Esta Release não conhece o modelo \`${id}\` no provider \`${provider}\`.`,
        `Use um destes: ${listed(catalog.names(provider))}. Um modelo mais novo que esta Release pede uma Release nova da Factory.`,
      );
      return;
    }
    if (!model.reasoning.includes(reasoning))
      yield errorIn(
        "unsupported-model",
        `${path}.reasoning`,
        `O modelo \`${id}\` não tem o nível de raciocínio \`${reasoning}\`.`,
        `Use um destes: ${listed(model.reasoning)}.`,
      );
    if (!model.priced)
      yield {
        severity: "warning",
        code: "model-without-price",
        path: `${path}.model`,
        message: `O modelo \`${id}\` não tem preço no catálogo. O custo dele aparece como desconhecido.`,
        fix: "Nada a corrigir. O limite de tempo é o que protege.",
        affected: [],
      };
  }

  return {
    async validate({ candidate, offer }) {
      const content = await definitionContent.read({ version: candidate });
      const findings = [
        ...Object.values(offer.profiles).flatMap((profile) => [...problemsOf(profile)]),
        ...(content.kind === "read"
          ? Object.entries(content.definition.agents).flatMap((agent) => loginsIn(agent, offer))
          : [notRead]),
      ];
      const severities = findings.map(({ severity }) => severity);
      if (severities.includes("error")) return { kind: "incompatible", findings };
      return {
        kind: severities.includes("inconclusive") ? "inconclusive" : "compatible",
        findings,
      };
    },
  };
}

/** An agent and the ones it calls run in one process, which has one login of the subscription. */
function loginsIn(
  [name, { delegates }]: readonly [string, Agent],
  { queues }: Offer,
): readonly Finding[] {
  const loginsOf = (agent: string) =>
    queues[agent]!.filter(usesClaudeCode).map(({ credential }) => credential);
  const loginsWith = (count: number) =>
    new Set([name, ...delegates.slice(0, count)].flatMap(loginsOf));
  // The first one that brings another login is where the team looks.
  const place = delegates.findIndex((_, index) => loginsWith(index + 1).size > 1);
  if (place === -1) return [];
  return [
    errorIn(
      "several-subscription-logins",
      `agents/${name}.delegates[${place}]`,
      `O agente \`${name}\` e os que ele chama usam logins diferentes da assinatura: ${listed(loginsWith(delegates.length))}.`,
      "Use a mesma credencial nos perfis deles.",
    ),
  ];
}
