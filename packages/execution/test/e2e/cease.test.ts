import { readdirSync } from "node:fs";
import { join } from "node:path";
import { sampleDefinition } from "@factory/definition/api-test/definition-content";
import { expect, test, type TestContext } from "vitest";
import type { AgentHost } from "../../src/application/agent-port.ts";
import { agentMachine, diskFiles } from "../doubles/agent-machine.ts";
import { flush, orderOf } from "../application/ceasing.ts";
import { working } from "../invocation.ts";
import { requestOf } from "../request.ts";
import { executionFor } from "./execution.ts";

/** The Controller fell with an agent at work, and nothing began yet in the next one. */
async function fallen(t: TestContext) {
  const script = [{ say: "I begin." }, { hang: true }] as const;
  const machines: ReturnType<typeof agentMachine>[] = [];
  const execution = await executionFor(t, ({ directory }) => {
    machines[0] ??= agentMachine(() => script, { files: diskFiles, directory });
    return machines[0].agents();
  });
  const { runs, definitionContent, module } = execution;
  definitionContent.keep(sampleDefinition());
  await module().workRuns.implement(requestOf("r1", "u1"));
  runs.update("r1", (run) => working(run));
  // It told the message, and the Controller fell before it was recorded.
  const host: Partial<AgentHost> = { counted: async () => undefined };
  const agent = machines[0]!.agents().processes.create(orderOf(null), host as AgentHost);
  agent.turn({ kind: "correct", text: "Go on." }).catch(() => undefined);
  const process = machines[0]!.processes.get("i1")!;
  return { ...execution, process, next: await execution.restart() };
}

test("with the loop, an agent in memory ends, and its session is kept on the disk", async (t) => {
  const { runs, clock, directory, process, next } = await fallen(t);
  next.start();
  await expect
    .poll(async () => {
      await clock.advance(250);
      return runs.find("r1")!.invocations[0]!.commands;
    })
    .toBe("stopped");
  expect(process.isAlive).toBe(false);
  const [occurrence] = runs.find("r1")!.occurrences;
  expect(occurrence).toMatchObject({ spent: { costMicroUsd: 10_000 } });
  expect(readdirSync(join(directory, "contents"))).toEqual([occurrence!.session!.digest]);
  expect(readdirSync(join(directory, "agents"))).toEqual([]);
});

test("the module stops only after the end in progress is recorded", async (t) => {
  const { runs, sandboxOperation, next } = await fallen(t);
  const at = "2026-12-30T10:00:00.000Z";
  const call = { invocation: "i1", number: 1, delegation: null, tool: "bash", at };
  runs.update("r1", (run) => run, [{ kind: "call-started", ...call }]);
  const asked = Promise.withResolvers<void>();
  const answer = Promise.withResolvers<{ kind: "stopped" }>();
  sandboxOperation.interrupt = async () => {
    asked.resolve();
    return await answer.promise;
  };
  next.start();
  await asked.promise;
  const commandsAtTheEnd = next.stop().then(() => runs.find("r1")!.invocations[0]!.commands);
  await flush();
  answer.resolve({ kind: "stopped" });
  expect(await commandsAtTheEnd).toBe("stopped");
});
