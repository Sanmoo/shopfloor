import { sampleDefinition } from "@factory/definition/api-test/definition-content";
import { assert, describe } from "vitest";
import {
  runReserveContractTests,
  type RunReserveSetup,
  runReserveStandIn,
} from "../../api-test/run-reserve.ts";
import type { AgentHost } from "../../src/application/agent-port.ts";
import { finalOf } from "../../src/domain/finishing.ts";
import { orderOf } from "../application/ceasing.ts";
import { type AgentMachine, agentMachine, diskFiles } from "../doubles/agent-machine.ts";
import { working } from "../invocation.ts";
import { finished } from "../finished.ts";
import { requestOf } from "../request.ts";
import { executionFor, startedExecutionFor } from "./execution.ts";

runReserveContractTests("stand-in", async () => {
  const reserve = runReserveStandIn();
  return {
    open: async () => {
      reserve.isStopping = false;
      return reserve;
    },
    stop: async () => void (reserve.isStopping = true),
    reserveOf: async (run) => reserve.reserves.get(run),
    finish: async (run, outcome) => {
      const spent = { seconds: 60, costMicroUsd: 10_000, unknownMessages: 0 };
      reserve.finals.set(run, { kind: "final", outcome, spent });
      return spent;
    },
    work: async (spent) => {
      const run = `working-${reserve.working.size + reserve.reserves.size}`;
      reserve.working.set(run, spent);
      return { run, isStopped: async () => !reserve.working.has(run) };
    },
  };
});

/** Agents that work until somebody stops them. They outlive the module, and the test puts each one in the record. */
function agentsAtWork() {
  let machine: AgentMachine;
  const agentsIn = ({ directory }: { readonly directory: string }) => {
    machine ??= agentMachine(() => [{ hang: true }], { files: diskFiles, directory });
    return machine.agents();
  };
  const workIn =
    (execution: Awaited<ReturnType<typeof executionFor>>): RunReserveSetup["work"] =>
    async ({ minutes, costMicroUsd }) => {
      const { runs, module, advanceUntil, definitionContent } = execution;
      const run = `working-${runs.all().length}`;
      definitionContent.keep(sampleDefinition());
      await module().workRuns.implement(requestOf(run, `unit-of-${run}`));
      const id = `i-${run}`;
      runs.update(run, (current) => {
        const { occurrences, ...rest } = working(current, { id });
        const spent = { seconds: minutes * 60, costMicroUsd, unknownMessages: 0 };
        return { ...rest, occurrences: occurrences.map((each) => ({ ...each, spent })) };
      });
      machine
        .agents()
        .processes.create({ ...orderOf(null), run, invocation: id }, {} as AgentHost)
        .turn({ kind: "correct", text: "Go on." })
        .catch(() => undefined);
      const invocation = () => runs.find(run)!.invocations[0]!;
      return {
        run,
        async isStopped() {
          const { end } = invocation();
          if (end === null) return false;
          module().start();
          await advanceUntil(() => invocation().endedAt !== null);
          return end.cause.startsWith("reserve-") && !machine.processes.get(id)!.isAlive;
        },
      };
    };
  return { agentsIn, workIn };
}

const finishIn =
  ({
    runs,
    module,
    definitionContent,
  }: Awaited<ReturnType<typeof executionFor>>): RunReserveSetup["finish"] =>
  async (run, outcome) => {
    definitionContent.keep(sampleDefinition());
    await module().workRuns.implement(requestOf(run, run.replace("r", "u")));
    runs.update(run, (current) => finished(current, outcome));
    return finalOf(runs.find(run)!)!.spent;
  };

runReserveContractTests("real", async (t) => {
  const { agentsIn, workIn } = agentsAtWork();
  const execution = await executionFor(t, agentsIn);
  const { records, runs, stop, restart } = execution;
  return {
    open: async () => (await restart()).runReserve,
    stop,
    reserveOf: async (run) => runs.find(run)?.reserve ?? records.earlyReserve(run),
    finish: finishIn(execution),
    work: workIn(execution),
  };
});

describe("over runs that already started", () => {
  runReserveContractTests("real", async (t) => {
    const { agentsIn, workIn } = agentsAtWork();
    const execution = await startedExecutionFor(t, agentsIn);
    const { records, runs, stop, restart } = execution;
    return {
      open: async () => (await restart()).runReserve,
      stop,
      async reserveOf(run) {
        assert.isUndefined(records.earlyReserve(run));
        return runs.find(run)!.reserve;
      },
      finish: finishIn(execution),
      work: workIn(execution),
    };
  });
});
