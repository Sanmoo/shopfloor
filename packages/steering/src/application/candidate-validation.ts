import type { CandidateValidation } from "@factory/definition/api/candidate-validation";
import type { DefinitionContent } from "@factory/definition/api/definition-content";
import type {
  Agent,
  Definition,
  Finding,
  Named,
  Offer,
  Profile,
  Step,
} from "@factory/definition/api/types";
import type { Binding } from "../domain/ticket/ticket.ts";
import type { TicketRepository } from "./ports.ts";

/** What is wrong for one unit, before anybody says which. */
type Found = Omit<Finding, "affected">;

const notRead = (message: string, fix: string): Found => ({
  severity: "inconclusive",
  code: "not-read",
  path: null,
  message,
  fix,
});

/** `constructor` is a name that the team may give, and every object has one. */
const declared = <T>(items: Named<T>, name: string): T | undefined =>
  Object.hasOwn(items, name) ? items[name] : undefined;

const agentsOf = (steps: readonly Step[]): readonly string[] =>
  steps.flatMap((step) => {
    switch (step.kind) {
      case "agent":
        return [step.agent];
      case "choose":
        return [...step.cases, step.otherwise].flatMap((branch) => agentsOf(branch.steps));
      case "publish":
      case "end":
        return [];
    }
  });

/** Who works for the unit, also when only another agent calls it. */
function agentsIn({ agents, processes }: Definition, process: string): ReadonlySet<string> {
  const found = new Set(agentsOf(processes[process]!.entries.implement));
  // What is added meanwhile is visited too.
  for (const name of found) for (const delegate of agents[name]!.delegates) found.add(delegate);
  return found;
}

type Target = { readonly name: string; readonly allowed: readonly string[] | null };

/** The one of the unit in the candidate. A repository is of one target only, and its name may be another now. */
function targetIn({ targets }: Definition, { repository, target }: Binding): Target {
  // GitHub does not tell upper case from lower case in the name of a repository.
  const wanted = repository.toLowerCase();
  const same = Object.entries(targets).find(([, one]) => one.repository.toLowerCase() === wanted);
  const [name, found] = same ?? [target, declared(targets, target)];
  return { name, allowed: found?.allowedDestinations ?? null };
}

/** null: nothing is forbidden. */
const isAllowed = (to: string, list: readonly string[] | null) =>
  list === null || list.includes(to);

/** `queue`: undefined when the agent left. */
function inQueue(
  agent: string,
  queue: readonly Profile[] | undefined,
  isAllowedTo: (provider: string) => boolean,
): readonly Found[] {
  if (queue === undefined)
    return [
      {
        severity: "error",
        code: "agent-in-use",
        path: null,
        message: `O agente \`${agent}\` saiu, e um Trabalho em andamento ainda o usa.`,
        fix: `Mantenha \`agents/${agent}.yaml\` até esse Trabalho encerrar, mesmo que a Factory avise que nada o usa.`,
      },
    ];
  return queue.flatMap(({ provider }, index): readonly Found[] =>
    isAllowedTo(provider)
      ? []
      : [
          {
            severity: "error",
            code: "live-destination-not-allowed",
            path: `agents/${agent}.models[${index}]`,
            message: `A fila de \`${agent}\` oferece \`${provider}\`, e um Trabalho em andamento não pode enviar dados a ele.`,
            fix: `Se \`allowedDestinations\` do alvo deixou de ter \`${provider}\`, devolva-o a ela. Senão, tire o perfil da fila ou espere esse Trabalho encerrar.`,
          },
        ],
  );
}

const listed = (names: Iterable<string>) => Array.from(names, (name) => `\`${name}\``).join(", ");

/** An agent and the ones it calls run in one process, with one login of the subscription. Who calls whom is in the bound version. */
function inLogins(agent: string, { delegates }: Agent, queues: Offer["queues"]): readonly Found[] {
  const profiles = [agent, ...delegates].flatMap((name) => declared(queues, name) ?? []);
  const ofSubscription = profiles.filter(({ provider }) => provider === "claude-bridge");
  const logins = new Set(ofSubscription.map(({ credential }) => credential));
  if (delegates.length === 0 || logins.size < 2) return [];
  return [
    {
      severity: "error",
      code: "several-subscription-logins",
      path: `agents/${agent}.models`,
      message: `Num Trabalho em andamento, \`${agent}\` ainda chama ${listed(delegates)}, e nesta Definição eles usam logins diferentes da assinatura: ${listed(logins)}.`,
      fix: "Use a mesma credencial nos perfis deles até esse Trabalho encerrar.",
    },
  ];
}

const inServers = ({ mcp }: Agent, { name, allowed }: Target): readonly Found[] =>
  Object.keys(mcp)
    .filter((server) => !isAllowed(`mcp:${server}`, allowed))
    .map((server) => ({
      severity: "warning",
      code: "live-use-restricted",
      path: `targets.${name}.allowedDestinations`,
      message: `\`${name}\` deixa de permitir \`mcp:${server}\`, que um Trabalho em andamento usa. Ele pode parar na próxima atividade.`,
      fix: "Se é o que você quer, aplique. Senão, devolva o destino à lista.",
    }));

/** What the unit loses with the candidate. `candidate`: null when its copy is damaged, and only the offer is known. */
function lossesOf(
  binding: Binding,
  bound: Definition,
  candidate: Definition | null,
  { queues }: Offer,
): readonly Found[] {
  const target = candidate ? targetIn(candidate, binding) : { name: "", allowed: null };
  const isAllowedTo = (provider: string) =>
    isAllowed(provider, binding.allowedDestinations) && isAllowed(provider, target.allowed);
  return [...agentsIn(bound, binding.process)].flatMap((agent) => [
    ...inQueue(agent, declared(queues, agent), isAllowedTo),
    ...inLogins(agent, bound.agents[agent]!, queues),
    ...inServers(bound.agents[agent]!, target),
  ]);
}

/** The same problem of several units is one finding. */
function merged(found: readonly (readonly [use: string, Found])[]): readonly Finding[] {
  const groups = Map.groupBy(found, ([, one]) => JSON.stringify(one));
  return [...groups.values()].map((group) => ({
    ...group[0]![1],
    affected: [...new Set(group.map(([use]) => use))],
  }));
}

/** Whether the candidate takes from an open unit something that it still uses. Everything is a local read: the deadline changes nothing. */
export function createCandidateValidation({
  tickets,
  definitionContent,
}: {
  readonly tickets: Pick<TicketRepository, "openUnits">;
  readonly definitionContent: DefinitionContent;
}): CandidateValidation {
  return {
    async validate({ candidate: version, offer }) {
      const read = await definitionContent.read({ version });
      const candidate = read.kind === "read" ? read.definition : null;

      const found: (readonly [string, Found])[] = [];
      for (const { use, definition, binding } of tickets.openUnits()) {
        const add = (one: Found) => void found.push([use, one]);
        if (binding === null) {
          const message = `O registro de ${use} não pode ser lido.`;
          add(notRead(message, "Siga «Registro estragado», no guia de instalação."));
          continue;
        }
        const bound = await definitionContent.read({ version: definition });
        if (bound.kind === "read")
          lossesOf(binding, bound.definition, candidate, offer).forEach(add);
        else
          add(
            notRead(
              `A cópia da Definição ${definition}, usada por um Trabalho em andamento, não pode ser lida.`,
              `Rode \`factory definition check ${binding.commit}\`: isso conserta a cópia. Não aplique esse commit: confira de novo o seu.`,
            ),
          );
      }

      const unread = notRead(
        "A cópia guardada desta Definição não pode ser lida.",
        "Confira de novo.",
      );
      const findings = [...(candidate ? [] : [{ ...unread, affected: [] }]), ...merged(found)];
      const severities = findings.map(({ severity }) => severity);
      if (severities.includes("error")) return { kind: "incompatible", findings };
      return {
        kind: severities.includes("inconclusive") ? "inconclusive" : "compatible",
        findings,
      };
    },
  };
}
