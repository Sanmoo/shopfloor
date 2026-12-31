import { operatingConditionStandIn } from "@factory/administration/api-test/operating-condition";
import { modelQueueStandIn } from "@factory/definition/api-test/model-queue";
import { accessGrantsStandIn } from "@factory/resources/api-test/access-grants";
import { sandboxOperationStandIn } from "@factory/resources/api-test/sandbox-operation";
import { sandboxSituationStandIn } from "@factory/resources/api-test/sandbox-situation";
import { textOf } from "@factory/shared/clock";
import { controlledClock } from "@factory/shared/controlled-clock";
import type { AgentOrder } from "../../src/application/agent-port.ts";
import { createCease } from "../../src/application/cease.ts";
import { createParticipation } from "../../src/application/participation.ts";
import { createRunOrders } from "../../src/application/run-orders.ts";
import type { Supervisor, Supervisors } from "../../src/application/ports.ts";
import { recover } from "../../src/application/recover.ts";
import { requireEnd } from "../../src/domain/cessation.ts";
import type { Invocation, RequiredEnd } from "../../src/domain/invocation.ts";
import { agentMachine, memoryFiles } from "../doubles/agent-machine.ts";
import type { Move } from "../doubles/agent-script.ts";
import { sessionsInMemory } from "../doubles/kept-sessions.ts";
import { nothing, recordsInMemory } from "../doubles/records.ts";
import { supervisorOf } from "../doubles/supervisor.ts";
import { endless, reach, type Writes } from "../doubles/writes.ts";
import { profile, working } from "../invocation.ts";
import { started } from "../started.ts";

export const start = "2026-12-30T10:00:00.000Z";
/** The value of a credential, which nothing may repeat. */
export const secret = "marked-credential";

type SimpleCause = Exclude<
  RequiredEnd["cause"],
  "not-started" | "provider-failed" | "delegate-quota"
>;

export const orderOf = (session: string | null): AgentOrder => ({
  invocation: "i1",
  run: "r1",
  agent: { name: "builder", systemPrompt: null, tools: ["bash"], skills: [], mcp: [] },
  profile: { profile, credential: secret, unavailable: null },
  delegates: [],
  result: {},
  hasPullRequest: false,
  retries: 0,
  views: [],
  workingDirectory: "/workspace",
  toolOutputs: "/workspace/tool-outputs/i1",
  session: session === null ? null : { file: session },
});

/** One run at 10:00, with an agent that plays `script` in its sandbox, and everything that outlives a Controller. */
export function factory(script: readonly Move[], change: Partial<Invocation> = {}) {
  const clock = controlledClock(start);
  const kept = nothing();
  kept.runs.set("r1", working(started, change));
  const files = memoryFiles();
  const machine = agentMachine(() => script, { files });
  /** Every command goes on until somebody interrupts it. */
  const commands: string[] = [];
  const operation = sandboxOperationStandIn(async ({ argv, signal }) => {
    commands.push(argv.at(-1)!);
    await new Promise((resolve) => signal.addEventListener("abort", resolve));
    return { exitCode: 0 };
  });
  operation.open("sb1");
  const situation = sandboxSituationStandIn();
  situation.situations.set("sb1", { kind: "alive" });
  const grants = accessGrantsStandIn();
  const operatingCondition = operatingConditionStandIn();
  const modelQueue = modelQueueStandIn();
  modelQueue.queues = { builder: [profile] };
  /** What a tool of the Factory answers with. */
  const tool = Promise.withResolvers<string>();
  let ids = 0;

  /** A Controller, over what the last one left. `writes`: falls after some. */
  function controller(writes: Writes = endless()) {
    const { runs, records } = recordsInMemory(kept, writes);
    const { processes, sessions: agentSessions } = machine.agents(writes);
    const { sessions, folders } = sessionsInMemory({ files, processes: machine.processes }, writes);
    const supervisors: Supervisors = new Map<string, Supervisor>();
    const cease = createCease({
      runs,
      supervisors,
      processes,
      agentSessions,
      sessions,
      folders,
      sandboxOperation: {
        ...operation,
        async interrupt(request) {
          reach(writes);
          const answer = await operation.interrupt(request);
          writes.done += 1;
          return answer;
        },
      },
      sandboxSituation: situation,
      accessGrants: {
        ...grants,
        async end(request) {
          reach(writes);
          const answer = await grants.end(request);
          writes.done += 1;
          return answer;
        },
      },
      modelQueue,
      newId: () => `stop-${++ids}`,
      now: () => textOf(clock.now()),
      sleep: (ms, signal) => clock.sleep(ms, signal),
      wake: () => undefined,
    });
    const orders = {
      runs,
      records,
      supervisors,
      operatingCondition,
      sandboxSituation: situation,
      newId: () => `stop-${++ids}`,
      now: () => textOf(clock.now()),
      wake: () => undefined,
    };
    return {
      ...cease,
      ...createRunOrders(orders),
      ...createParticipation(orders),
      runs,
      supervisors,
      /** Starts the agent, with the first turn. `session`: the one it continues. */
      begin: async (session: string | null = null) => {
        for (const id of kept.runs.get("r1")!.invocations[0]!.grants) {
          const items = [
            { name: id, purpose: "model" as const, reference: "claude", destination: "claude" },
          ];
          const owner = { type: "work" as const, unit: "u1" };
          await grants.grant({ id, owner, items, restrictions: [] });
        }
        const ids = { run: "r1", invocation: "i1", sandbox: "sb1" };
        const attended = supervisorOf(ids, {
          runs,
          sandboxOperation: operation,
          clock,
          tool: () => tool.promise,
          wake: () => undefined,
        });
        supervisors.set("i1", attended.supervisor);
        const agent = processes.create(orderOf(session), attended.host);
        attended.attend(agent);
        // A Controller that fell hears nothing more.
        agent.turn({ kind: "correct", text: "Go on." }).catch(() => undefined);
        await flush();
        return agent;
      },
      require: (cause: SimpleCause = "level") => {
        const at = textOf(clock.now());
        runs.update("r1", (current) => requireEnd(current, { at, cause }, () => true));
      },
      recover: () => recover({ runs, sessions, folders }),
      /** Runs what is due once, as the loop does, while the time passes. undefined: nothing is due. */
      work: async (signal = new AbortController().signal) => {
        const [object] = cease.objects();
        const [operation] = object === undefined ? [] : cease.plan(object).due;
        if (!operation) return undefined;
        const begun = clock.elapsed();
        const answer = await through(operation.run(signal));
        return { again: answer?.waitSeconds, took: clock.elapsed() - begun };
      },
    };
  }

  /** The time passes until it is settled. */
  async function through<Answer>(work: Promise<Answer>): Promise<Answer> {
    let isSettled = false;
    const settle = () => void (isSettled = true);
    work.then(settle, settle);
    await flush();
    while (!isSettled) {
      await clock.advance(250);
      await flush();
    }
    return await work;
  }

  return {
    clock,
    kept,
    files,
    machine,
    commands,
    operation,
    situation,
    grants,
    operatingCondition,
    modelQueue,
    tool,
    controller,
    run: () => kept.runs.get("r1")!,
    invocation: () => kept.runs.get("r1")!.invocations[0]!,
    occurrence: () => kept.runs.get("r1")!.occurrences[0]!,
    /** The kept sessions. */
    contents: () => [...files.texts.keys()].filter((path) => path.startsWith("contents/")),
  };
}

export const flush = () => new Promise((resolve) => setImmediate(resolve));
