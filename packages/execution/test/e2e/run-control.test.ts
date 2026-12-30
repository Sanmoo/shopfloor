import { assert, describe, vi } from "vitest";
import { runControlContractTests, runControlStandIn } from "../../api-test/run-control.ts";
import { working } from "../invocation.ts";
import { sampleDefinition } from "@factory/definition/api-test/definition-content";
import { requestOf } from "../request.ts";
import { executionFor, startedExecutionFor } from "./execution.ts";

runControlContractTests("stand-in", async () => {
  const control = runControlStandIn();
  return {
    open: async () => {
      control.isStopping = false;
      return control;
    },
    stop: async () => void (control.isStopping = true),
    levelOf: async (run) => control.levels.get(run) ?? { version: 0, level: "free" },
    agents: null,
    needEnvironment: async (run) => {
      control.needs.set(run, "n1");
      return "n1";
    },
    release: async (run) => {
      control.needs.set(run, "n2");
      return "n2";
    },
  };
});

/** What the module needs from outside to say that it needs an environment. */
function environment({
  module,
  runs,
  images,
  definitionContent,
  clock,
}: Awaited<ReturnType<typeof executionFor>>) {
  const asked = async (run: string) => {
    module().start();
    return await vi.waitFor(async () => {
      await clock.advance(1000);
      const { need } = runs.find(run)!;
      assert(need !== null);
      return need;
    });
  };
  return {
    needEnvironment: async (run: string) => {
      definitionContent.keep(sampleDefinition());
      await module().workRuns.implement(requestOf(run, "u1"));
      return await asked(run);
    },
    release: async (run: string) => {
      images.respond = () => ({ kind: "slot-unusable" });
      return await asked(run);
    },
  };
}

runControlContractTests("real", async (t) => {
  const execution = await executionFor(t);
  const { records, stop, restart } = execution;
  return {
    ...environment(execution),
    open: async () => (await restart()).runControl,
    stop,
    levelOf: async (run) => records.earlyLevel(run),
    agents: null,
  };
});

describe("over runs that already started", () => {
  runControlContractTests("real", async (t) => {
    const execution = await startedExecutionFor(t);
    const { records, runs, stop, restart } = execution;
    return {
      ...environment(execution),
      open: async () => (await restart()).runControl,
      stop,
      async levelOf(run) {
        assert.equal(records.earlyLevel(run).version, 0);
        return runs.find(run)!.level;
      },
      agents: {
        begin: async (run) => runs.update(run, (current) => working(current)),
        hasToEnd: async (run) => runs.find(run)!.invocations[0]!.end !== null,
      },
    };
  });
});
