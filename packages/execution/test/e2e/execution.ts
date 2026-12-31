import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { inspect } from "node:util";
import { harnessSettingsStandIn } from "@factory/administration/api-test/harness-settings";
import { operatingConditionStandIn } from "@factory/administration/api-test/operating-condition";
import {
  definitionContentStandIn,
  sampleDefinition,
} from "@factory/definition/api-test/definition-content";
import { modelQueueStandIn } from "@factory/definition/api-test/model-queue";
import { accessGrantsStandIn } from "@factory/resources/api-test/access-grants";
import { imagesStandIn } from "@factory/resources/api-test/images";
import { sandboxOperationStandIn } from "@factory/resources/api-test/sandbox-operation";
import { sandboxSituationStandIn } from "@factory/resources/api-test/sandbox-situation";
import { sandboxesStandIn } from "@factory/resources/api-test/sandboxes";
import { controlledClock } from "@factory/shared/controlled-clock";
import { memoryDatabase } from "@factory/shared/sqlite";
import { expect, type TestContext, vi } from "vitest";
import type { Log } from "@factory/shared/log";
import { advanceAuthorizationStandIn } from "../../api-test/advance-authorization.ts";
import { changeAroundActivityStandIn } from "../../api-test/change-around-activity.ts";
import { changeToolsStandIn } from "../../api-test/change-tools.ts";
import { ticketReadingStandIn } from "../../api-test/ticket-reading.ts";
import { recordsIn, runsIn, steps } from "../../src/adapters/records.ts";
import {
  type Adapters,
  createExecution,
  type Execution,
  type Lifecycle,
} from "../../src/module.ts";
import { agentMachine, diskFiles } from "../doubles/agent-machine.ts";
import { profile } from "../invocation.ts";
import { requestOf } from "../request.ts";

export const instant = "2026-12-30T10:00:00.000Z";

/** The value of a credential, which the module may never repeat. */
export const secret = "marked-credential";

const idleAgents = ({ directory }: { directory: string }) =>
  agentMachine(() => [{ hang: true }], { files: diskFiles, directory }).agents();

/** The real module, over a database in memory and a folder of its own. `agentsIn`: other agents, over that folder. Without it, they wait. */
export async function executionFor(
  t: TestContext,
  agentsIn: (deps: { directory: string; log: Log }) => Adapters["agents"] = idleAgents,
  adapters: Partial<Adapters> = {},
) {
  const folder = await mkdtemp(join(tmpdir(), "execution-"));
  // The last thing of all, also when a check at the end fails.
  t.onTestFinished(() => rm(folder, { recursive: true }));
  const directory = join(folder, "execution");
  await mkdir(directory);
  const memory = memoryDatabase(steps);
  const operatingCondition = operatingConditionStandIn();
  const definitionContent = definitionContentStandIn();
  const harnessSettings = harnessSettingsStandIn();
  harnessSettings.values = { piRetries: 5, simultaneousDelegations: 2 };
  const clock = controlledClock(instant);
  const log = vi.fn<Log>();
  const sandboxOperation = sandboxOperationStandIn(
    ({ signal }) =>
      new Promise((resolve) => signal.addEventListener("abort", () => resolve({ exitCode: 0 }))),
  );
  const sandboxSituation = sandboxSituationStandIn();
  const accessGrants = accessGrantsStandIn();
  const modelQueue = modelQueueStandIn();
  modelQueue.queues = { builder: [profile], "spec-reviewer": [profile] };
  const images = imagesStandIn();
  const offered = sandboxesStandIn();
  /** What it offers runs, and answers. */
  const sandboxes = {
    ...offered,
    async request(request: Parameters<typeof offered.request>[0]) {
      const answer = await offered.request(request);
      if (answer.kind === "ready" && !sandboxSituation.situations.has(answer.resource)) {
        sandboxOperation.open(answer.resource);
        sandboxSituation.situations.set(answer.resource, { kind: "alive" });
      }
      return answer;
    },
  };
  const authorization = advanceAuthorizationStandIn();
  for (const [unit, run] of [
    ["u1", "r1"],
    ["u2", "r2"],
  ] as const)
    authorization.units.set(unit, { run, answer: { kind: "yes" } });
  const change = changeAroundActivityStandIn();
  change.commits.set("c1", { "a.ts": "one" });
  change.declarations.set("c1", { Dockerfile: "FROM debian:13" });
  change.target = "c1";
  /** While it is there, whoever slept does not go on: the loop does nothing. */
  let pause: PromiseWithResolvers<void> | undefined;
  const deps = {
    directory,
    clock: {
      ...clock,
      async sleep(ms: number, signal?: AbortSignal) {
        await clock.sleep(ms, signal);
        await pause?.promise;
      },
    },
    log,
    operatingCondition,
    definitionContent,
    modelQueue,
    sandboxOperation,
    sandboxSituation,
    accessGrants,
    images,
    sandboxes,
    advanceAuthorization: { steering: authorization },
    changeAroundActivity: { engineering: change },
    harnessSettings,
    changeTools: { engineering: changeToolsStandIn() },
    ticketReading: { steering: ticketReadingStandIn() },
  };
  const create = () =>
    createExecution(deps, {
      ...adapters,
      openDatabase: () => memory.open(),
      agents: agentsIn(deps),
    });
  let module: Execution & Lifecycle = await create();
  const database = memory.open();
  t.onTestFinished(async () => {
    pause?.resolve();
    await module.stop();
    module.close();
    const { read } = database;
    const tables = read.all("SELECT name FROM sqlite_schema WHERE type = 'table'");
    const rows = tables.map(({ name }) => read.all(`SELECT * FROM ${String(name)}`));
    expect(JSON.stringify([rows, log.mock.calls.map(([line]) => inspect(line))])).not.toContain(
      secret,
    );
    database.close();
    memory.discard();
  });
  return {
    clock,
    /** What is recorded, without the module. */
    database,
    records: recordsIn(database),
    runs: runsIn(database, clock),
    directory,
    log,
    definitionContent,
    modelQueue,
    sandboxOperation,
    sandboxSituation,
    accessGrants,
    images,
    sandboxes,
    change,
    module: () => module,
    stop: async () => void (operatingCondition.isStopping = true),
    /** Until the end of the test, the module only does what it is asked for. */
    pauseLoop: () => void (pause = Promise.withResolvers()),
    /** As a disk may leave it. */
    damage: (run: string) =>
      database.transaction((db) => db.run("UPDATE runs SET document = '{' WHERE id = ?", run)),
    /** Over the same records, as a new Controller. */
    restart: async () => {
      await module.stop();
      module.close();
      operatingCondition.isStopping = false;
      module = await create();
      await module.recover();
      return module;
    },
  };
}

/** `r1` and `r2`, the runs of the cases, already started. */
export async function startedExecutionFor(
  t: TestContext,
  agentsIn?: Parameters<typeof executionFor>[1],
) {
  const execution = await executionFor(t, agentsIn);
  execution.definitionContent.keep(sampleDefinition());
  const { workRuns } = execution.module();
  for (const [run, unit] of [
    ["r1", "u1"],
    ["r2", "u2"],
  ] as const)
    expect(await workRuns.implement(requestOf(run, unit))).toEqual({ kind: "accepted" });
  return execution;
}
