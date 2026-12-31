import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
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
import { systemClock } from "@factory/shared/clock";
import { controlledClock } from "@factory/shared/controlled-clock";
import { memoryDatabase } from "@factory/shared/sqlite";
import { expect, type TestContext, vi } from "vitest";
import type { Log } from "@factory/shared/log";
import { advanceAuthorizationStandIn } from "../../api-test/advance-authorization.ts";
import { changeAroundActivityStandIn } from "../../api-test/change-around-activity.ts";
import { changeToolsStandIn } from "../../api-test/change-tools.ts";
import { publishActivityStandIn } from "../../api-test/publish-activity.ts";
import { runEndingsStandIn } from "../../api-test/run-endings.ts";
import { runEventsStandIn } from "../../api-test/run-events.ts";
import { ticketReadingStandIn } from "../../api-test/ticket-reading.ts";
import { recordsIn, runsIn, steps } from "../../src/adapters/records.ts";
import type { KeptSession } from "../../src/domain/invocation.ts";
import {
  type Adapters,
  createExecution,
  type Execution,
  type Lifecycle,
} from "../../src/module.ts";
import { agentMachine, diskFiles } from "../doubles/agent-machine.ts";
import { profile } from "../invocation.ts";
import { requestOf } from "../request.ts";
import { consistentAnswers } from "./answers.ts";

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
  /** Until then, each command goes on, unless somebody interrupts it. */
  const commandsEnd = Promise.withResolvers<void>();
  const sandboxOperation = sandboxOperationStandIn(async ({ signal }) => {
    const aborted = new Promise((resolve) => signal.addEventListener("abort", resolve));
    await Promise.race([aborted, commandsEnd.promise]);
    return { exitCode: 0 };
  });
  const sandboxSituation = sandboxSituationStandIn();
  const accessGrants = accessGrantsStandIn();
  const modelQueue = modelQueueStandIn();
  modelQueue.queues = { builder: [profile], "spec-reviewer": [profile] };
  const images = imagesStandIn();
  const offered = sandboxesStandIn();
  /** What it offers runs, and answers. */
  const sandboxes = {
    ...offered,
    /** One that the run has since before the test. */
    async offer(resource: string) {
      offered.answers.set(resource, { kind: "ready", resource });
      const image = { image: "image-1", preparation: 1 };
      await sandboxes.request({
        id: resource,
        owner: { type: "work", unit: "u1" },
        slot: "a1",
        image,
      });
    },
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
  for (const number of [1, 2, 8, 9, 10, 11])
    authorization.units.set(`u${number}`, { run: `r${number}`, answer: { kind: "yes" } });
  const change = changeAroundActivityStandIn();
  change.commits.set("c1", { "a.ts": "one" });
  change.declarations.set("c1", { Dockerfile: "FROM debian:13" });
  change.target = "c1";
  const publishing = publishActivityStandIn();
  const steering = runEventsStandIn();
  const endings = { steering: runEndingsStandIn(), engineering: runEndingsStandIn() };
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
    publishActivity: { engineering: publishing },
    ticketReading: { steering: ticketReadingStandIn() },
    runEvents: { steering },
    runEndings: endings,
  };
  /** Who waits for a record looks for it after each one. */
  const looks = new Set<() => void>();
  const openDatabase = () => {
    const opened = memory.open();
    const transaction: typeof opened.transaction = (work) => {
      const result = opened.transaction(work);
      for (const look of looks) look();
      return result;
    };
    return { ...opened, transaction };
  };
  const create = () =>
    createExecution(deps, {
      ...adapters,
      openDatabase,
      agents: agentsIn(deps),
    });
  let module: Execution & Lifecycle = await create();
  const database = memory.open();
  t.onTestFinished(async () => {
    pause?.resolve();
    await module.stop();
    try {
      const answers = await consistentAnswers(module, database);
      const { read } = database;
      const tables = read.all("SELECT name FROM sqlite_schema WHERE type = 'table'");
      const rows = tables.map(({ name }) => read.all(`SELECT * FROM ${String(name)}`));
      const logged = log.mock.calls.map(([line]) => inspect(line));
      const told = [steering.received, endings.steering.received, endings.engineering.received];
      const kept = await readdir(join(directory, "contents"), { withFileTypes: true });
      const sessions = kept
        .filter((entry) => entry.isFile())
        .map(({ parentPath, name }) => readFile(join(parentPath, name), "utf8"));
      const all = JSON.stringify([rows, answers, logged, told, await Promise.all(sessions)]);
      expect(all).not.toContain(secret);
      // Where the substitute of Resources puts each one: the module knows the path, and never the value.
      expect(all).not.toContain("/credentials/");
    } finally {
      module.close();
      database.close();
      memory.discard();
    }
  });
  return {
    clock,
    publishing,
    steering,
    endings,
    /** What is recorded, without the module. */
    database,
    records: recordsIn(database),
    runs: runsIn(database, clock),
    directory,
    log,
    definitionContent,
    modelQueue,
    sandboxOperation,
    endCommands: () => commandsEnd.resolve(),
    sandboxSituation,
    accessGrants,
    images,
    sandboxes,
    change,
    module: () => module,
    /** Until the module records what passes the check. What it does before that is real I/O, and takes any time. */
    recorded: (check: () => void) =>
      new Promise<void>((resolve) => {
        const look = () => {
          try {
            check();
          } catch {
            // It is not there yet. If it never is, the test reaches its limit.
            return;
          }
          looks.delete(look);
          // The operation that recorded it ends first. Until then, to wake the loop would only make it wait.
          setImmediate(resolve);
        };
        looks.add(look);
        look();
      }),
    /** The clock goes on until it is so. Between two steps, the real I/O of the module takes any time. */
    advanceUntil: async (isSo: () => boolean) => {
      while (!isSo()) {
        await clock.advance(250);
        await systemClock.sleep(5);
      }
    },
    /** The requester gives a slot for each need, as soon as it hears of it. */
    giveSlots() {
      const given = new Set<string>();
      looks.add(() => {
        for (const found of runsIn(database, clock).open()) {
          const { need } = steering.known(found.id);
          if (need === null || given.has(need)) continue;
          given.add(need);
          const slot = { run: found.id, need, allocation: `slot-${given.size}` };
          // Who said it ends first.
          setImmediate(() => {
            module.runControl.provideEnvironment(slot).catch(log);
          });
        }
      });
    },
    stop: async () => void (operatingCondition.isStopping = true),
    /** Until the end of the test, the module only does what it is asked for. */
    pauseLoop: () => void (pause = Promise.withResolvers()),
    /** As the Factory keeps it at the end of an agent. */
    keepSession: async (session: string, content: string): Promise<KeptSession> => {
      const digest = createHash("sha256").update(content).digest("hex");
      await writeFile(join(directory, "contents", digest), content);
      return { session, digest };
    },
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
