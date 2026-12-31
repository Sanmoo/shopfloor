import { assert, describe } from "vitest";
import type { Final } from "../../src/api/types.ts";
import { finalOf } from "../../src/domain/finishing.ts";
import { runControlContractTests, runControlStandIn } from "../../api-test/run-control.ts";
import { profile, working } from "../invocation.ts";
import { sampleDefinition } from "@factory/definition/api-test/definition-content";
import { finished } from "../finished.ts";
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
    waitForQuota: async (run) => {
      control.needs.set(run, null);
      control.waits.add(run);
    },
    goOn: async (run) => assert.isFalse(control.waits.has(run)),
    finish: async (run, outcome) => {
      const spent = { seconds: 60, costMicroUsd: 10_000, unknownMessages: 0 };
      control.finals.set(run, { kind: "final", outcome, spent });
      return spent;
    },
  };
});

/** What the module needs from outside to say that it needs an environment, or that it waits for quota. */
function environment({
  module,
  runs,
  records,
  images,
  definitionContent,
  advanceUntil,
}: Awaited<ReturnType<typeof executionFor>>) {
  const asked = async (run: string) => {
    module().start();
    await advanceUntil(() => runs.find(run)!.need !== null);
    return runs.find(run)!.need!;
  };
  const waitingOf = (run: string) => runs.find(run)!.occurrences[0]!.waiting;
  /** The loop of this module already began. */
  let begun: unknown;
  const begin = () => {
    if (begun !== module()) module().start();
    begun = module();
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
    waitForQuota: async (run: string) => {
      definitionContent.keep(sampleDefinition());
      const failedAt = "2026-12-30T10:00:00.000Z";
      records.keepQuota(profile, { failedAt, until: "2026-12-30T15:00:00.000Z" });
      await module().workRuns.implement(requestOf(run, run.replace("r", "u")));
      begin();
      await advanceUntil(() => waitingOf(run)?.kind === "quota");
    },
    finish: async (run: string, outcome: Final["outcome"]) => {
      definitionContent.keep(sampleDefinition());
      await module().workRuns.implement(requestOf(run, run.replace("r", "u")));
      runs.update(run, (current) => finished(current, outcome));
      return finalOf(runs.find(run)!)!.spent;
    },
    goOn: async (run: string) => {
      begin();
      await advanceUntil(() => waitingOf(run) === null);
    },
  };
}

runControlContractTests("real", async (t) => {
  const execution = await executionFor(t);
  const { records, runs, stop, restart } = execution;
  return {
    ...environment(execution),
    open: async () => (await restart()).runControl,
    stop,
    levelOf: async (run) => runs.find(run)?.level ?? records.earlyLevel(run),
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
