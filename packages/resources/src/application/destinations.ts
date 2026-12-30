import type { Definition, Finding, Offer, Step } from "@factory/definition/api/types";
import { isAllowed } from "../domain/grant.ts";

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

/** Who works in a target, also when only another agent calls it. */
function agentsIn({ agents, processes }: Definition, process: string): ReadonlySet<string> {
  const found = new Set(agentsOf(processes[process]!.entries.implement));
  // What is added meanwhile is visited too.
  for (const name of found) for (const delegate of agents[name]!.delegates) found.add(delegate);
  return found;
}

/** Where an agent sends data that its target forbids. */
export function forbiddenDestinations(
  definition: Definition,
  { queues }: Offer,
): readonly Finding[] {
  const destinationsOf = (agent: string) => [
    ...queues[agent]!.map(({ provider }, i) => ({ to: provider, path: `models[${i}]` })),
    ...Object.keys(definition.agents[agent]!.mcp).map((server) => ({
      to: `mcp:${server}`,
      path: `mcp.${server}`,
    })),
  ];
  return Object.entries(definition.targets).flatMap(([target, at]) => {
    const { allowedDestinations: allowed, implementation } = at;
    const restrictions = allowed === null ? [] : [allowed];
    return [...agentsIn(definition, implementation)].flatMap((agent) =>
      destinationsOf(agent)
        .filter(({ to }) => !isAllowed(to, restrictions))
        .map(({ to, path }): Finding => ({
          severity: "error",
          code: "destination-not-allowed",
          path: `agents/${agent}.${path}`,
          message: `O agente \`${agent}\` usa \`${to}\`, que o alvo \`${target}\` não permite.`,
          fix: `Acrescente \`${to}\` a \`allowedDestinations\` do alvo, ou troque o que o agente usa.`,
          affected: [],
        })),
    );
  });
}
