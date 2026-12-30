import { sampleDefinition } from "@factory/definition/api-test/definition-content";
import type { Definition, Profile, Step } from "@factory/definition/api/types";
import { expect, test } from "vitest";
import { forbiddenDestinations } from "../../src/application/destinations.ts";

const profile = (provider: string): Profile => ({
  name: provider,
  harness: "pi",
  provider,
  model: "one",
  reasoning: "high",
  credential: "login",
});
const { targets, agents, processes } = sampleDefinition();
const shop = targets["shop"]!;
const builder = { ...agents["builder"]!, mcp: {}, delegates: [] };
const runs = (agent: string): Step => {
  const [step] = processes["standard"]!.entries.implement;
  if (step?.kind !== "agent") throw new Error("the sample begins with an agent");
  return { ...step, name: agent, agent };
};

/** One target, with one process, in which `builder` works with `claude`. */
function look(change: {
  lists?: (readonly string[] | null)[];
  agents?: Definition["agents"];
  steps?: readonly Step[];
  queue?: string[];
}) {
  const { lists = [["claude"]], steps = [runs("builder")], queue = ["claude"] } = change;
  const all = change.agents ?? { builder };
  const definition = sampleDefinition({
    targets: Object.fromEntries(
      lists.map((allowedDestinations, i) => [`t${i}`, { ...shop, allowedDestinations }]),
    ),
    agents: all,
    processes: { standard: { ...processes["standard"]!, entries: { implement: steps } } },
  });
  const others = Object.keys(all).map((agent) => [agent, [profile("claude")]]);
  const queues = { ...Object.fromEntries(others), builder: queue.map(profile) };
  return forbiddenDestinations(definition, { profiles: {}, queues }).map(({ path }) => path);
}

const delegated = {
  builder: { ...builder, delegates: ["reviewer"] },
  reviewer: { ...builder, delegates: ["reader", "builder"] },
  reader: { ...builder, mcp: { logs: ["search"], wiki: ["search"] } },
};
const choice: Step = {
  kind: "choose",
  name: "which",
  cases: [
    {
      when: { kind: "is", value: { from: "change", step: "a", fact: "exists" }, expected: true },
      steps: [runs("one"), { kind: "end", name: "over", outcome: "complete", show: [] }],
    },
  ],
  otherwise: { steps: [runs("other")] },
};

test.each<{ what: string; given: Parameters<typeof look>[0]; paths: string[] }>([
  { what: "all of it is allowed", given: {}, paths: [] },
  {
    what: "a target without the list forbids nothing",
    given: { lists: [null], queue: ["claude", "openai"] },
    paths: [],
  },
  {
    what: "a profile of the queue",
    given: { queue: ["openai", "claude", "openai"] },
    paths: ["agents/builder.models[0]", "agents/builder.models[2]"],
  },
  {
    what: "a server of the agent of the step",
    given: { agents: { builder: { ...builder, mcp: { logs: ["search"] } } } },
    paths: ["agents/builder.mcp.logs"],
  },
  {
    what: "a server of who is only called by another agent, however far",
    given: { agents: delegated, lists: [["claude", "mcp:wiki"]] },
    paths: ["agents/reader.mcp.logs"],
  },
  {
    what: "the name of a server without `mcp:` allows a provider, and not the server",
    given: { agents: delegated, lists: [["claude", "mcp:wiki", "logs"]] },
    paths: ["agents/reader.mcp.logs"],
  },
  {
    what: "in each branch of a choice",
    given: {
      steps: [choice],
      agents: { one: { ...builder, mcp: { a: [] } }, other: { ...builder, mcp: { b: [] } } },
    },
    paths: ["agents/one.mcp.a", "agents/other.mcp.b"],
  },
  {
    what: "an agent that no target uses is not looked at",
    given: { agents: { builder, idle: { ...builder, mcp: { logs: [] } } } },
    paths: [],
  },
  {
    what: "of two targets, only the one that forbids",
    given: { lists: [["claude"], ["openai"], null] },
    paths: ["agents/builder.models[0]"],
  },
])("$what", ({ given, paths }) => {
  expect(look(given)).toEqual(paths);
});

test("says who sends the data, where, and what to do", () => {
  const claude = profile("claude-bridge");
  const queues = { builder: [claude], "spec-reviewer": [{ ...claude, provider: "openai" }] };
  expect(forbiddenDestinations(sampleDefinition(), { profiles: {}, queues })).toEqual([
    {
      severity: "error",
      code: "destination-not-allowed",
      path: "agents/spec-reviewer.models[0]",
      message: "O agente `spec-reviewer` usa `openai`, que o alvo `api` não permite.",
      fix: "Acrescente `openai` a `allowedDestinations` do alvo, ou troque o que o agente usa.",
      affected: [],
    },
  ]);
});
