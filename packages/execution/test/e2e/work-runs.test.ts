import { sampleDefinition } from "@factory/definition/api-test/definition-content";
import type { DefinitionVersion } from "@factory/definition/api/types";
import { assert, expect, test } from "vitest";
import { workRunsContractTests, workRunsStandIn } from "../../api-test/work-runs.ts";
import { requestOf } from "../request.ts";
import { executionFor, instant, startedExecutionFor } from "./execution.ts";

workRunsContractTests("stand-in", async () => {
  const runs = workRunsStandIn();
  return {
    open: async () => {
      runs.isStopping = false;
      return runs;
    },
    stop: async () => void (runs.isStopping = true),
    define: (version, names) => runs.define(version, names),
    damage: (version) => runs.damage(version),
    setLevel: async (run, order) => void runs.levels.set(run, order),
    setReserve: async (run, order) => void runs.reserves.set(run, order),
    async startedOf(run) {
      const started = runs.runs.get(run);
      return (
        started && {
          level: runs.levels.get(run) ?? { version: 0, level: "free" },
          reserve: runs.reserves.get(run)!,
          stops: started.stops,
        }
      );
    },
  };
});

workRunsContractTests("real", async (t) => {
  const { runs, definitionContent, module, stop, restart } = await executionFor(t);
  const { processes, targets } = sampleDefinition();
  const named = <T>(names: readonly string[], value: T) =>
    Object.fromEntries(names.map((name) => [name, value]));
  return {
    open: async () => (await restart()).workRuns,
    stop,
    define: (version, names) =>
      definitionContent.keep(
        sampleDefinition({
          version: version as DefinitionVersion,
          processes: named(names.processes, processes["standard"]!),
          targets: named(names.targets, targets["shop"]!),
        }),
      ),
    damage: (version) => definitionContent.damage(version as DefinitionVersion),
    async setLevel(run, order) {
      assert.equal((await module().runControl.setLevel({ run, ...order })).kind, "set");
    },
    async setReserve(run, order) {
      assert.equal((await module().runReserve.set({ run, ...order })).kind, "set");
    },
    async startedOf(run) {
      const started = runs.find(run);
      return (
        started && {
          level: started.level,
          reserve: started.reserve,
          stops: started.stops.flatMap(({ causes }) => causes.map(({ code }) => code)),
        }
      );
    },
  };
});

test("the first activity is due in the same record, and nothing began", async (t) => {
  const { runs } = await startedExecutionFor(t);
  expect(runs.find("r1")).toEqual({
    request: requestOf("r1", "u1"),
    startedAt: instant,
    level: { version: 0, level: "free" },
    reserve: { version: 1, minutes: 180, costMicroUsd: 20_000_000 },
    allocation: null,
    need: null,
    provided: [],
    lastEvent: 0,
    owed: [],
    sandbox: null,
    retained: null,
    invocations: [],
    resolvedStops: [],
    askedAlone: [],
    occurrences: [
      {
        position: "0",
        step: "build",
        attempt: 0,
        isAttemptOpen: false,
        since: instant,
        delay: null,
        waiting: null,
        declarations: 0,
        refusedImage: null,
        code: null,
        inputs: null,
        limits: { attempts: 3, minutes: 90, costMicroUsd: 12_500_000 },
        spent: { seconds: 0, costMicroUsd: 0, unknownMessages: 0 },
        queue: null,
        session: null,
        delivery: null,
        resends: 0,
        preservations: 0,
        publication: null,
        result: null,
      },
    ],
    decisions: [],
    end: null,
    stops: [],
    outcome: null,
    finishedAt: null,
  });
});

test("a process that cannot be read stops the whole run, with the reason and the act that resolves it", async (t) => {
  const { runs, definitionContent, module } = await executionFor(t);
  const definition = sampleDefinition();
  definitionContent.keep(definition);
  definitionContent.damage(definition.version);
  await module().workRuns.implement(requestOf("r1", "u1"));
  const run = runs.find("r1")!;
  // The requester hears of it as of any other.
  expect(run.owed).toMatchObject([{ number: 1, kind: "stop-opened", stop: run.stops[0] }]);
  expect(run).toMatchObject({
    occurrences: [],
    stops: [
      {
        stop: expect.stringMatching(/^[0-9a-f-]{36}$/),
        openedAt: instant,
        position: null,
        step: null,
        causes: [
          {
            code: "process-unreadable",
            fact: {
              code: "definition-unreadable",
              text: "a cópia guardada da Definição deste Trabalho está estragada",
            },
            acts: ["checkAgain"],
          },
        ],
      },
    ],
  });
});

test("the unit is free again when its run is final", async (t) => {
  const { runs, module } = await startedExecutionFor(t);
  const { workRuns } = module();
  runs.update("r1", (current) => ({ ...current, outcome: "ended" }));
  expect(await workRuns.implement(requestOf("r3", "u1"))).toEqual({ kind: "accepted" });
});

test("a damaged record holds its unit, and an order for that run is a defect", async (t) => {
  const { database, module } = await startedExecutionFor(t);
  const { workRuns, runControl } = module();
  database.transaction((db) => {
    db.run("UPDATE runs SET document = '{' WHERE id = 'r1'");
  });
  expect(await workRuns.implement(requestOf("r3", "u1"))).toEqual({ kind: "unit-busy", run: "r1" });
  const level = { version: 1, level: "ended" } as const;
  await expect(runControl.setLevel({ run: "r1", ...level })).rejects.toThrow("cannot be read");
  expect(await runControl.setLevel({ run: "r2", ...level })).toEqual({ kind: "set" });
});

test("who changes a run sees what the Installation withholds", async (t) => {
  const { database, runs } = await startedExecutionFor(t);
  const seen: unknown[] = [];
  const look = () =>
    runs.update("r1", (current, restriction) => {
      seen.push(restriction);
      return current;
    });
  look();
  for (const [start, finish] of [
    [1, 0],
    [0, 1],
  ] as const) {
    database.transaction((db) => {
      db.run("INSERT OR REPLACE INTO restriction VALUES (1, ?, ?)", start, finish);
    });
    look();
  }
  expect(seen).toEqual([
    { start: false, finish: false },
    { start: true, finish: false },
    { start: false, finish: true },
  ]);
});
