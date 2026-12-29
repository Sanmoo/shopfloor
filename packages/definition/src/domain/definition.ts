import type {
  AgentStep,
  Definition,
  DefinitionVersion,
  Named,
  Offer,
  Process,
  PublishStep,
  Step,
} from "../api/types.ts";
import type { Content, WrittenLimits, WrittenProcess, WrittenStep } from "./content.ts";

const mapped = <From, To>(items: Named<From>, change: (item: From) => To): Named<To> =>
  Object.fromEntries(Object.entries(items).map(([name, item]) => [name, change(item)]));

/** Whoever kept the version already checked that no limit is missing. */
function stepOf(step: WrittenStep, activity: WrittenLimits): Step {
  const stepsOf = (steps: readonly WrittenStep[]) => steps.map((inner) => stepOf(inner, activity));
  switch (step.kind) {
    case "agent":
      return { ...step, limits: { ...activity, ...step.limits } as AgentStep["limits"] };
    case "publish": {
      const { attempts = activity.attempts } = step.limits;
      return { ...step, limits: { attempts } as PublishStep["limits"] };
    }
    case "choose":
      return {
        ...step,
        cases: step.cases.map(({ when, steps }) => ({ when, steps: stepsOf(steps) })),
        otherwise: { steps: stepsOf(step.otherwise.steps) },
      };
    case "end":
      return step;
  }
}

const processOf = ({ description, limits, entries }: WrittenProcess): Process => ({
  description,
  limits: limits.total as Process["limits"],
  entries: { implement: entries.implement.map((step) => stepOf(step, limits.activity)) },
});

export const definitionOf = (version: DefinitionVersion, content: Content): Definition => ({
  version,
  mcpServers: content.mcpServers,
  targets: content.targets,
  sources: content.sources,
  agents: mapped(content.agents, ({ models: _models, ...agent }) => agent),
  processes: mapped(content.processes, processOf),
  prompts: content.prompts,
});

export const offerOf = ({ profiles, agents }: Content): Offer => ({
  profiles,
  queues: mapped(agents, ({ models }) => models.map((name) => profiles[name]!)),
});
