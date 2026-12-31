import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { sampleDefinition } from "@factory/definition/api-test/definition-content";
import { type TestContext, vi } from "vitest";
import { agentProcesses } from "../../src/adapters/agent-process/processes.ts";
import { agentSessions } from "../../src/adapters/agent-process/sessions.ts";
import type { AgentOrder } from "../../src/application/agent-port.ts";
import { type Act, playing } from "../doubles/agent-play.ts";
import { requestOf } from "../request.ts";
import { executionFor, secret } from "./execution.ts";

/** The real module, over agents that are processes of this machine, each one in a space of its own. */
export async function realAgentsFor(t: TestContext) {
  const script: { turns: readonly (readonly Act[])[] } = { turns: [] };
  const born: AgentOrder[] = [];
  /** Told of each agent just before it is created. */
  const witness = { creates: (): void => undefined };
  const agentsIn = (deps: Parameters<typeof agentProcesses>[0]) => ({
    processes: {
      ...agentProcesses(deps),
      create(...[order, host]: Parameters<ReturnType<typeof agentProcesses>["create"]>) {
        witness.creates();
        born.push(order);
        return agentProcesses(deps, { program: playing(script.turns) }).create(order, host);
      },
    },
    sessions: agentSessions(deps.directory),
  });
  const place = await executionFor(t, agentsIn);
  const { directory, log, accessGrants, definitionContent, module, runs, clock, sandboxOperation } =
    place;
  /** The machine, for the test to look at. */
  const { processes } = agentsIn({ directory, log });
  t.onTestFinished(async () => {
    for (const { invocation } of born) await processes.kill(invocation, null);
  });

  // Only what exists can be shown to the agent.
  const [login, token] = [join(directory, "login"), join(directory, "token")];
  await mkdir(login);
  await writeFile(join(login, "settings.json"), secret);
  await writeFile(token, secret);
  const grant = accessGrants.grant.bind(accessGrants);
  accessGrants.grant = async (request) => {
    const answer = await grant(request);
    if (answer.kind !== "granted") return answer;
    const paths = Object.keys(answer.paths).map((name) => [name, name === "model" ? login : token]);
    return { ...answer, paths: Object.fromEntries(paths) as typeof answer.paths };
  };

  const ran: { readonly id: string; readonly answer: Promise<{ readonly kind: string }> }[] = [];
  const run = sandboxOperation.run.bind(sandboxOperation);
  sandboxOperation.run = (request) => {
    const answer = run(request);
    ran.push({ id: request.id, answer });
    return answer;
  };

  const e1 = () => runs.find("r1")!;
  return {
    ...place,
    processes,
    sessions: agentSessions(directory),
    born,
    witness,
    /** How each command that arrived at the sandbox ended, in order. */
    ran,
    e1,
    /** The processes take the time that they take: in all of it, the clock never gets to the 2 minutes that one has to open. */
    inTime: (isSo: () => void | Promise<void>) =>
      vi.waitFor(
        async () => {
          await clock.advance(100);
          await isSo();
        },
        { timeout: 9000, interval: 10 },
      ),
    /** E1 starts. `turns`: what its agents do. */
    async start(turns: typeof script.turns, definition = sampleDefinition()) {
      script.turns = turns;
      definitionContent.keep(definition);
      definitionContent.apply(definition.version);
      module().start();
      await module().workRuns.implement({ ...requestOf("r1", "u1"), allocation: "a1" });
    },
  };
}
