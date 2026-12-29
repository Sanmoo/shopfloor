import { agentProcesses } from "../../src/adapters/agent-process/processes.ts";
import type { AgentHost, AgentOrder } from "../../src/application/agent-port.ts";
import { type Task, testProgram } from "./agent-task.ts";

/** A Controller whose agent leaves a grandchild behind. It tells who they are, and waits to be killed. */
process.once("message", async ({ directory, order }: { directory: string; order: AgentOrder }) => {
  const agents = agentProcesses({ directory, log: () => undefined }, { program: testProgram });
  const agent = agents.create(order, {} as AgentHost);
  const ready = await agent.ready;
  const task: Task = { do: "leave-grandchild" };
  await agent.turn({ kind: "correct", text: JSON.stringify(task) });
  process.send?.(ready);
});
