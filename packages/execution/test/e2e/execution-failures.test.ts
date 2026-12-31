import { sampleDefinition } from "@factory/definition/api-test/definition-content";
import { vi } from "vitest";
import {
  executionFailuresContractTests,
  executionFailuresStandIn,
} from "../../api-test/execution-failures.ts";
import { working } from "../invocation.ts";
import { requestOf } from "../request.ts";
import { executionFor, instant } from "./execution.ts";

executionFailuresContractTests("stand-in", async () => {
  const failures = executionFailuresStandIn();
  const list = (change: Partial<typeof failures.kept>) =>
    void (failures.kept = { failures: [], unconfirmed: [], unreadable: [], ...change });
  let passed = 0;
  return {
    failures,
    async fail() {
      list({
        failures: [
          {
            object: "events/r1/steering",
            operation: "deliver",
            times: 1,
            firstAt: instant,
            nextAt: "2026-12-30T10:00:01.000Z",
            message: "Error: broken",
            exhausted: false,
          },
        ],
      });
    },
    goOn: async () => list({}),
    askToStop: async () => "i1",
    async wait(seconds) {
      passed += seconds;
      const text =
        "Um processo de agente não comprovou a parada. Encerre o processo na máquina, ou reinicie a máquina. Depois, deixe o Controlador rodando: é ele que confere.";
      if (passed >= 600)
        list({ unconfirmed: [{ invocation: "i1", unit: "u1", since: instant, text }] });
    },
    damage: async () => list({ unreadable: [{ run: "r1", unit: "u1" }] }),
  };
});

executionFailuresContractTests("real", async (t) => {
  const { module, definitionContent, steering, clock, runs, damage, recorded, database } =
    await executionFor(t);
  definitionContent.keep(sampleDefinition());
  const failed = () => database.read.all("SELECT * FROM failures").length;
  const start = () => module().workRuns.implement(requestOf("r1", "u1"));
  return {
    failures: module().executionFailures,
    async fail() {
      vi.spyOn(steering, "environmentNeeded").mockRejectedValueOnce(new Error("broken"));
      module().start();
      await start();
      await recorded(() => {
        if (failed() === 0) throw new Error("not yet");
      });
    },
    async goOn() {
      await clock.advance(1000);
      await recorded(() => {
        if (failed() > 0) throw new Error("not yet");
      });
    },
    async askToStop() {
      await start();
      runs.update("r1", (run) => working(run, { end: { at: instant, cause: "level" } }));
      return "i1";
    },
    wait: (seconds) => clock.advance(seconds * 1000),
    async damage() {
      await start();
      damage("r1");
    },
  };
});
