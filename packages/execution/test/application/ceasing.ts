import { harnessSettingsStandIn } from "@factory/administration/api-test/harness-settings";
import { operatingConditionStandIn } from "@factory/administration/api-test/operating-condition";
import { modelQueueStandIn } from "@factory/definition/api-test/model-queue";
import { accessGrantsStandIn } from "@factory/resources/api-test/access-grants";
import {
  sandboxOperationStandIn,
  type TestCommand,
  type TestResult,
} from "@factory/resources/api-test/sandbox-operation";
import { sandboxSituationStandIn } from "@factory/resources/api-test/sandbox-situation";
import { textOf } from "@factory/shared/clock";
import { controlledClock } from "@factory/shared/controlled-clock";
import type { Log } from "@factory/shared/log";
import { vi } from "vitest";
import { changeToolsStandIn } from "../../api-test/change-tools.ts";
import { ticketReadingStandIn } from "../../api-test/ticket-reading.ts";
import { alarmsOf } from "../../src/adapters/alarm.ts";
import type { AgentHost, AgentOrder } from "../../src/application/agent-port.ts";
import { createCease } from "../../src/application/cease.ts";
import { createExecutionFailures } from "../../src/application/execution-failures.ts";
import { createParticipation } from "../../src/application/participation.ts";
import { createRunOrders } from "../../src/application/run-orders.ts";
import type { Supervisor, Supervisors } from "../../src/application/ports.ts";
import { createQuotas } from "../../src/application/quotas.ts";
import { recover } from "../../src/application/recover.ts";
import { createSupervision, type Supervised } from "../../src/application/supervisor.ts";
import { requireEnd } from "../../src/domain/cessation.ts";
import type { Invocation, RefusedDelivery, RequiredEnd } from "../../src/domain/invocation.ts";
import { agentMachine, memoryFiles } from "../doubles/agent-machine.ts";
import type { Move } from "../doubles/agent-script.ts";
import { sessionsInMemory } from "../doubles/kept-sessions.ts";
import { nothing, recordsInMemory } from "../doubles/records.ts";
import { endless, reach, type Writes } from "../doubles/writes.ts";
import { profile, working } from "../invocation.ts";
import { started } from "../started.ts";

export const start = "2026-12-30T10:00:00.000Z";
/** The value of a credential, which nothing may repeat. */
export const secret = "marked-credential";

type SimpleCause = Exclude<
  RequiredEnd["cause"],
  "not-started" | "provider-failed" | "delegate-quota" | RefusedDelivery["cause"]
>;

export const orderOf = (session: string | null): AgentOrder => ({
  invocation: "i1",
  run: "r1",
  agent: { name: "builder", systemPrompt: null, tools: ["bash"], skills: [], mcp: [] },
  profile: { profile, credential: secret, unavailable: null },
  delegates: [
    {
      name: "reviewer",
      description: "Reviews the code",
      systemPrompt: null,
      tools: ["read"],
      skills: [],
      mcp: [],
      queue: [{ profile, credential: secret, unavailable: null }],
    },
  ],
  result: {},
  hasPullRequest: false,
  retries: 0,
  views: [],
  workingDirectory: "/workspace",
  toolOutputs: "/workspace/tool-outputs/i1",
  session: session === null ? null : { file: session },
});

/** What attends the first agent. */
export const ofFirst: Supervised = {
  run: "r1",
  invocation: "i1",
  queueOf: (agent) => `queue of ${agent}`,
};

/** One run at 10:00, with an agent that plays `script` in its sandbox, and everything that outlives a Controller. */
export function factory(script: readonly Move[], change: Partial<Invocation> = {}) {
  const clock = controlledClock(start);
  const kept = nothing();
  kept.runs.set("r1", working(started, { turns: [], ...change }));
  const files = memoryFiles();
  const machine = agentMachine(() => script, { files });
  /** What each command answers at once. Without it here, it goes on until somebody interrupts it. */
  const results = new Map<string, TestResult>();
  const ran: TestCommand[] = [];
  const operation = sandboxOperationStandIn(async (command) => {
    ran.push(command);
    const result = results.get(command.argv.at(-1)!);
    if (result) return result;
    await new Promise((resolve) => command.signal.addEventListener("abort", resolve));
    return { exitCode: 0 };
  });
  operation.open("sb1");
  const situation = sandboxSituationStandIn();
  situation.situations.set("sb1", { kind: "alive" });
  const grants = accessGrantsStandIn();
  const operatingCondition = operatingConditionStandIn();
  const modelQueue = modelQueueStandIn();
  modelQueue.queues = { builder: [profile] };
  const harnessSettings = harnessSettingsStandIn();
  harnessSettings.values = { piRetries: 5, simultaneousDelegations: 2 };
  const ticketReading = ticketReadingStandIn();
  const changeTools = changeToolsStandIn();
  const log = vi.fn<Log>();
  /** Until it is resolved, the tracker does not answer. */
  const tool = Promise.withResolvers<void>();
  let ids = 0;
  const newId = () => `stop-${++ids}`;
  const now = () => textOf(clock.now());

  /** A Controller, over what the last one left. `writes`: falls after some. */
  function controller(writes: Writes = endless()) {
    const { runs, records } = recordsInMemory(kept, writes);
    const { processes, sessions: agentSessions } = machine.agents(writes);
    const { sessions, folders } = sessionsInMemory({ files, processes: machine.processes }, writes);
    const supervisors: Supervisors = new Map<string, Supervisor>();
    const quotas = createQuotas({ records, now });
    /** Each time that something asked the loop to look at an object. */
    const woken: string[] = [];
    let waiting = 0;
    let host: AgentHost;
    const supervise = createSupervision({
      runs,
      processes: {
        ...processes,
        create(order, given) {
          host = given;
          return processes.create(order, given);
        },
      },
      quotas,
      harnessSettings,
      sandboxOperation: operation,
      sandboxSituation: situation,
      changeTools,
      ticketReading: {
        async read(request) {
          await tool.promise;
          return await ticketReading.read(request);
        },
      },
      elapsed: () => clock.elapsed(),
      setAlarm(ms) {
        const alarm = alarmsOf(clock)(ms);
        waiting += 1;
        const rung = alarm.rung.finally(() => (waiting -= 1));
        return { ...alarm, rung };
      },
      report: log,
      now,
      newId,
      wake: (object) => void woken.push(object),
    });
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
      newId,
      now,
      sleep: (ms, signal) => clock.sleep(ms, signal),
      wake: () => undefined,
    });
    const orders = {
      runs,
      records,
      supervisors,
      operatingCondition,
      sandboxSituation: situation,
      newId,
      now,
      wake: () => undefined,
    };
    return {
      ...cease,
      ...createRunOrders(orders),
      ...createParticipation(orders),
      executionFailures: createExecutionFailures({ runs, supervisors, failures: () => [], now }),
      runs,
      records,
      supervisors,
      quotas,
      supervise,
      woken,
      /** How many alarms may still ring. Each one holds the process of the Controller. */
      alarms: () => waiting,
      /** Starts the agent, with the first turn. `session`: the one it continues. */
      begin: async (session: string | null = null, change: Partial<AgentOrder> = {}) => {
        for (const id of kept.runs.get("r1")!.invocations[0]!.grants) {
          const items = [
            { name: id, purpose: "model" as const, reference: "claude", destination: "claude" },
          ];
          const owner = { type: "work" as const, unit: "u1" };
          await grants.grant({ id, owner, items, restrictions: [] });
        }
        const attended = supervise(ofFirst);
        supervisors.set("i1", attended);
        await attended.create({ ...orderOf(session), ...change });
        const stopping = new AbortController();
        const first = attended.turn({ kind: "correct", text: "Go on." }, stopping.signal);
        // A Controller that fell hears nothing more.
        first.catch(() => undefined);
        await flush();
        const fall = () => {
          writes.last = writes.done;
          stopping.abort();
        };
        return { ...attended, first, stopping, fall, host: host! };
      },
      require: (cause: SimpleCause = "level") => {
        runs.update("r1", (current) => requireEnd(current, { at: now(), cause }, () => true));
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
    results,
    ran,
    /** What each command that began said. */
    commands: () => ran.map(({ argv }) => argv.at(-1)),
    operation,
    situation,
    grants,
    operatingCondition,
    modelQueue,
    harnessSettings,
    ticketReading,
    changeTools,
    log,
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
