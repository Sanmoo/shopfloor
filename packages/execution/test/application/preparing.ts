import { harnessSettingsStandIn } from "@factory/administration/api-test/harness-settings";
import { operatingConditionStandIn } from "@factory/administration/api-test/operating-condition";
import {
  definitionContentStandIn,
  sampleDefinition,
} from "@factory/definition/api-test/definition-content";
import { modelQueueStandIn } from "@factory/definition/api-test/model-queue";
import { accessGrantsStandIn } from "@factory/resources/api-test/access-grants";
import { imagesStandIn } from "@factory/resources/api-test/images";
import {
  sandboxOperationStandIn,
  type TestCommand,
} from "@factory/resources/api-test/sandbox-operation";
import { sandboxSituationStandIn } from "@factory/resources/api-test/sandbox-situation";
import { sandboxesStandIn } from "@factory/resources/api-test/sandboxes";
import { textOf } from "@factory/shared/clock";
import { controlledClock } from "@factory/shared/controlled-clock";
import { advanceAuthorizationStandIn } from "../../api-test/advance-authorization.ts";
import { changeAroundActivityStandIn } from "../../api-test/change-around-activity.ts";
import { changeToolsStandIn } from "../../api-test/change-tools.ts";
import { type PublishRequest, publishActivityStandIn } from "../../api-test/publish-activity.ts";
import { runEndingsStandIn } from "../../api-test/run-endings.ts";
import { runEventsStandIn } from "../../api-test/run-events.ts";
import { ticketReadingStandIn } from "../../api-test/ticket-reading.ts";
import type { ChangeAroundActivity } from "../../src/api/change-around-activity.ts";
import { alarmsOf } from "../../src/adapters/alarm.ts";
import type { AgentOrder, TurnEnd } from "../../src/application/agent-port.ts";
import { createAccept } from "../../src/application/accept.ts";
import { createAuthorize } from "../../src/application/authorize.ts";
import { createCease } from "../../src/application/cease.ts";
import { createChooseProfile } from "../../src/application/choose-profile.ts";
import { createCompareQueues } from "../../src/application/compare-queues.ts";
import { createDefects } from "../../src/application/defects.ts";
import { createDeliver } from "../../src/application/deliver.ts";
import { createNativeAnswers } from "../../src/application/native-answers.ts";
import { createParticipation } from "../../src/application/participation.ts";
import type { SetAlarm, Supervisors } from "../../src/application/ports.ts";
import { environmentsInUse } from "../../src/application/in-use.ts";
import { createLeave } from "../../src/application/leave.ts";
import { createProvideEnvironment } from "../../src/application/provide-environment.ts";
import { createPublish } from "../../src/application/publish.ts";
import { createQuotas } from "../../src/application/quotas.ts";
import { recover } from "../../src/application/recover.ts";
import { createRetryQuota } from "../../src/application/retry-quota.ts";
import { createRunOrders } from "../../src/application/run-orders.ts";
import { createStartAgent, type StartAgent } from "../../src/application/start-agent.ts";
import { createStopActs } from "../../src/application/stop-acts.ts";
import { createSupervision } from "../../src/application/supervisor.ts";
import { noticing } from "../../src/application/telling.ts";
import { createWork } from "../../src/application/work.ts";
import { changeOccurrence } from "../../src/domain/cessation.ts";
import type { Inspection } from "../../src/domain/judgement.ts";
import type { Run } from "../../src/domain/run.ts";
import { agentMachine, memoryFiles } from "../doubles/agent-machine.ts";
import type { AgentScript } from "../doubles/agent-script.ts";
import { sessionsInMemory } from "../doubles/kept-sessions.ts";
import { materialsInMemory } from "../doubles/materials.ts";
import { nothing, recordsInMemory } from "../doubles/records.ts";
import { endless, reach, type Writes } from "../doubles/writes.ts";
import { profile } from "../invocation.ts";
import { started } from "../started.ts";

type InspectRequest = Parameters<ChangeAroundActivity["inspect"]>[0];
type PreserveRequest = Parameters<ChangeAroundActivity["preserve"]>[0];

export const start = "2026-12-30T10:00:00.000Z";
export const definition = sampleDefinition();

const equippedOnly: StartAgent = async ({ record, position }) => {
  record((run) => changeOccurrence(run, position, (each) => ({ ...each, delay: null })));
  return { again: { waitSeconds: 60 } };
};

/**
 * `r1` at 10:00, with an allocation, everything that it needs from outside, and what outlives a Controller. `script`: what each agent does.
 * Without it, no agent starts: it stops when the sandbox has it all.
 */
export function preparing(change: Partial<Run> = {}, kept = nothing(), script?: AgentScript) {
  const clock = controlledClock(start);
  kept.runs.set("r1", { ...started, allocation: "a1", ...change });
  const authorization = advanceAuthorizationStandIn();
  authorization.units.set("u1", { run: "r1", answer: { kind: "yes" } });
  const condition = operatingConditionStandIn();
  const definitionContent = definitionContentStandIn();
  definitionContent.keep(definition);
  definitionContent.apply(definition.version);
  const modelQueue = modelQueueStandIn();
  modelQueue.queues = { builder: [profile], "spec-reviewer": [profile] };
  const engineering = changeAroundActivityStandIn();
  engineering.commits.set("c1", { "a.ts": "one" });
  engineering.declarations.set("c1", { Dockerfile: "FROM debian:13" });
  engineering.target = "c1";
  const publishing = publishActivityStandIn();
  /** Who hears of the run. */
  const steering = { events: runEventsStandIn(), endings: runEndingsStandIn() };
  const ofEngineering = runEndingsStandIn();
  const images = imagesStandIn();
  const sandboxes = sandboxesStandIn();
  /** The commands that run now. Each one goes on until somebody interrupts it. */
  const commands = new Set<TestCommand>();
  const operation = sandboxOperationStandIn(async (command) => {
    commands.add(command);
    await new Promise((resolve) => command.signal.addEventListener("abort", resolve));
    commands.delete(command);
    return { exitCode: 0 };
  });
  const situation = sandboxSituationStandIn();
  const materials = materialsInMemory();
  const grants = accessGrantsStandIn();
  const harnessSettings = harnessSettingsStandIn();
  harnessSettings.values = { piRetries: 5, simultaneousDelegations: 2 };
  const files = memoryFiles();
  const machine = agentMachine(script ?? (() => []), { files });
  /** The models that this Release does not know. */
  const unknownModels = new Set<string>();
  /** Told of each agent just before it is created, and of each access just before it ends. */
  const witness = {
    creates(_order: AgentOrder, _supervisors: Supervisors): void {},
    ends(_grant: string): void {},
    /** And of how each turn ended, and of each answer about a delivery, as soon as there is one. */
    turns(_end: TurnEnd): void {},
    publishes(_request: PublishRequest): void {},
    inspects(_request: InspectRequest, _answer: Inspection): void {},
    /** And of each time that the work of a sandbox is asked to be saved, and of each sandbox that nobody uses any more. */
    preserves(_request: PreserveRequest): void {},
    releases(_resource: string): void {},
  };
  /** What was asked of who prepares something outside, with the identity of each request. */
  const calls: string[] = [];
  /** Happens while the call with that text is answered, or while the `definition` or the `queue of` an agent is read. */
  const during = new Map<string, () => void | Promise<void>>();
  /** Every one of those, and also what is asked of the machine, in the order in which they were asked. */
  const points: string[] = [];
  /** Waited for when nobody got the question yet, and when nobody heard the answer. */
  const course = { reached: async (_point: number, _moment: "asked" | "answered") => {} };
  async function answerTo<Answer>(name: string, call: () => Promise<Answer>): Promise<Answer> {
    const point = points.push(name);
    await course.reached(point, "asked");
    try {
      await during.get(name)?.();
      return await call();
    } finally {
      await course.reached(point, "answered");
    }
  }
  const logged: object[] = [];
  /** Each access that was asked for. */
  const granting: Parameters<typeof grants.grant>[0][] = [];
  /** How many may still ring. Each one holds the process of the Controller. */
  const alarms = { waiting: 0 };
  /** The loop has something new to do. */
  const bell = { wake: (_object?: string): void => undefined };
  /** How many folders are being copied: they are real, and take any time. */
  const disk = { reads: 0 };
  let ids = 0;

  /** The sandbox runs, and answers. */
  function offer(resource: string) {
    if (situation.situations.has(resource)) return;
    operation.open(resource);
    situation.situations.set(resource, { kind: "alive" });
  }
  if (change.sandbox?.resource) {
    const { request: id, resource } = change.sandbox;
    offer(resource);
    // Resources gave it to the run before.
    sandboxes.answers.set(id, { kind: "ready", resource });
    const [owner, image] = [
      { type: "work", unit: "u1" },
      { image: "image-1", preparation: 1 },
    ] as const;
    sandboxes.request({ id, owner, slot: "a1", image }).catch(() => undefined);
  }

  /** The first attempt got the code, in a sandbox that is not there any more. */
  async function startUnit() {
    const first = { unit: "u1", run: "r1", position: "0", attempt: 1 };
    await engineering.effectiveDeclaration({ ...first, request: 1 });
    await engineering.prepare({ ...first, sandbox: "sb0", mayModify: true });
  }

  /** A Controller, over what the last one left. `writes`: falls after some. Each call is one: it was made, and the answer may be lost. */
  function controller(writes: Writes = endless()) {
    const { runs: known, records } = recordsInMemory(kept, writes);
    const now = () => textOf(clock.now());
    const runs = noticing(known, now);
    async function asked<Answer>(name: string, call: () => Promise<Answer>): Promise<Answer> {
      reach(writes);
      calls.push(name);
      return await answerTo(name, async () => {
        const answer = await call();
        writes.done += 1;
        return answer;
      });
    }
    const deps = {
      runs,
      operatingCondition: {
        check: (request: Parameters<typeof condition.check>[0]) =>
          asked(request.act, () => condition.check(request)),
      },
      newId: () => `id-${++ids}`,
      now,
      wake: (object?: string) => bell.wake(object),
    };
    const supervisors: Supervisors = new Map();
    const inUse = environmentsInUse();
    const orders = {
      ...deps,
      records,
      supervisors,
      operatingCondition: condition,
      sandboxSituation: situation,
    };
    const moment = () => ({ now: deps.now(), newId: deps.newId });
    const log = (entry: object) => void logged.push(entry);
    const quotas = createQuotas({ records, now: deps.now });
    const authorize = createAuthorize({
      ...deps,
      advanceAuthorization: {
        steering: {
          check: (request) => asked("authorization", () => authorization.check(request)),
        },
      },
    });
    const content = {
      ...definitionContent,
      read: (request: Parameters<typeof definitionContent.read>[0]) =>
        answerTo("definition", () => definitionContent.read(request)),
      applied: () => answerTo("applied", () => definitionContent.applied()),
    };
    const queues = {
      current: (request: Parameters<typeof modelQueue.current>[0]) =>
        answerTo(`queue of ${request.agent}`, () => modelQueue.current(request)),
    };
    const chooseProfile = createChooseProfile({
      modelQueue: queues,
      quotas,
      catalog: {
        find: ({ provider, model: id }) =>
          unknownModels.has(id) ? null : { provider, id, reasoning: ["high"], priced: true },
        supports: () => true,
        names: () => [],
      },
    });
    const agents = machine.agents(writes);
    const contents = sessionsInMemory({ files, processes: machine.processes }, writes);
    const sessions: typeof contents.sessions = {
      ...contents.sessions,
      add: (source) => answerTo("keep session", () => contents.sessions.add(source)),
      check: (digest) => answerTo("check session", () => contents.sessions.check(digest)),
      remove: (digest) => answerTo("remove session", () => contents.sessions.remove(digest)),
    };
    const folders: typeof contents.folders = {
      ...contents.folders,
      discard: (id) => answerTo("discard folder", () => contents.folders.discard(id)),
    };
    const processes: typeof agents.processes = {
      create(order, host) {
        witness.creates(order, supervisors);
        const agent = agents.processes.create(order, host);
        return {
          ...agent,
          ready: answerTo("ready", () => agent.ready),
          turn: (message) =>
            answerTo("turn", async () => {
              const end = await agent.turn(message);
              witness.turns(end);
              return end;
            }),
        };
      },
      read: (...request) => answerTo("machine", () => agents.processes.read(...request)),
      kill: (...request) => answerTo("kill", () => agents.processes.kill(...request)),
    };
    const agentSessions: typeof agents.sessions = {
      left: (id) => answerTo("sessions", () => agents.sessions.left(id)),
      messages: (path) => answerTo("messages", () => agents.sessions.messages(path)),
    };
    const accessGrants: typeof grants = {
      ...grants,
      grant: (request) =>
        asked(`grant ${request.items.map(({ name }) => name).join(" ")}`, () => {
          granting.push(request);
          return grants.grant(request);
        }),
      end: (request) =>
        asked("end of access", () => {
          witness.ends(request.id);
          return grants.end(request);
        }),
    };
    const setAlarm: SetAlarm = (ms) => {
      const alarm = alarmsOf(clock)(ms);
      alarms.waiting += 1;
      return { ...alarm, rung: alarm.rung.finally(() => (alarms.waiting -= 1)) };
    };
    const supervise = createSupervision({
      ...deps,
      processes,
      quotas,
      harnessSettings,
      sandboxOperation: {
        ...operation,
        run: (request) => answerTo("run", () => operation.run(request)),
        interrupt: (request) => answerTo("cancel", () => operation.interrupt(request)),
      },
      sandboxSituation: situation,
      changeTools: changeToolsStandIn(),
      ticketReading: ticketReadingStandIn(),
      elapsed: () => clock.elapsed(),
      setAlarm,
      report: log,
    });
    const preparations = {
      hand: (request: Parameters<typeof materials.hand>[0]) =>
        asked("folder", () => materials.hand(request)),
      assemble: (request: Parameters<typeof materials.assemble>[0]) =>
        asked(`assemble ${request.run}/${request.folder}`, () => materials.assemble(request)),
    };
    const startAgent = createStartAgent({
      ...deps,
      supervisors,
      supervise,
      authorize,
      chooseProfile,
      harnessSettings: { current: () => answerTo("settings", () => harnessSettings.current()) },
      definitionContent: content,
      accessGrants,
      materials: preparations,
      sessions,
      agentSessions,
      setAlarm,
      log,
    });
    const cease = createCease({
      ...deps,
      supervisors,
      processes,
      agentSessions,
      sessions,
      folders,
      sandboxOperation: {
        ...operation,
        interrupt: (request) => asked("interrupt", () => operation.interrupt(request)),
      },
      sandboxSituation: {
        ...situation,
        verify: (request) => answerTo("verify", () => situation.verify(request)),
      },
      accessGrants,
      modelQueue: queues,
      sleep: (ms, signal) => clock.sleep(ms, signal),
    });
    const around: typeof engineering = {
      ...engineering,
      effectiveDeclaration: (request) =>
        asked(`declaration ${request.attempt}/${request.request}`, () =>
          engineering.effectiveDeclaration(request),
        ),
      prepare: (request) =>
        asked(`prepare ${request.attempt} ${request.sandbox}`, () => engineering.prepare(request)),
      inspect: (request) =>
        asked(`inspect ${request.delivery}`, async () => {
          const answer = await engineering.inspect(request);
          witness.inspects(request, answer);
          return answer;
        }),
      preserve(request) {
        witness.preserves(request);
        const { final, cessation } = request;
        return asked(`preserve ${cessation}${final ? " final" : ""}`, () =>
          engineering.preserve(request),
        );
      },
    };
    const accept = createAccept({
      ...deps,
      supervisors,
      inUse,
      definitionContent: content,
      changeAroundActivity: { engineering: around },
      bytesOf: (text) => Buffer.byteLength(text),
    });
    const work = createWork({
      ...deps,
      supervisors,
      inUse,
      authorize,
      chooseProfile,
      startAgent: script ? startAgent : equippedOnly,
      definitionContent: content,
      changeAroundActivity: { engineering: around },
      images: {
        obtain: (request) =>
          asked(`image ${request.slot}`, async () => await images.respond(request)),
      },
      sandboxes: {
        ...sandboxes,
        request: (request) =>
          asked(`sandbox ${request.id}`, async () => {
            const answer = await sandboxes.request(request);
            if (answer.kind === "ready") offer(answer.resource);
            return answer;
          }),
      },
      sandboxOperation: {
        ...operation,
        putContent: (request) =>
          asked(`put ${request.name} ${request.identity}`, async () => {
            disk.reads += 1;
            return await operation.putContent(request).finally(() => (disk.reads -= 1));
          }),
      },
      sandboxSituation: {
        read: (request) => answerTo("situation", () => situation.read(request)),
        verify: (request) => asked("verify", () => situation.verify(request)),
      },
      materials: preparations,
      log,
    });
    const leave = createLeave({
      ...deps,
      inUse,
      changeAroundActivity: { engineering: around },
      sandboxes: {
        ...sandboxes,
        releaseUse(request) {
          witness.releases(request.resource);
          return asked("release", () => sandboxes.releaseUse(request));
        },
      },
      moment,
    });
    /** It is recorded there, and the answer may be lost. It is no point: nothing else of the run waits for it. */
    const heard =
      <Event, Answer>(tell: (event: Event) => Promise<Answer>) =>
      async (event: Event): Promise<Answer> => {
        reach(writes);
        const answer = await tell(event);
        writes.done += 1;
        return answer;
      };
    const { events, endings } = steering;
    const hearing = (by: typeof endings): typeof endings => ({
      ...by,
      concluded: heard((event) => by.concluded(event)),
      ended: heard((event) => by.ended(event)),
    });
    const deliver = createDeliver({
      runs,
      folders,
      runEvents: {
        steering: {
          stopOpened: heard((event) => events.stopOpened(event)),
          stopResolved: heard((event) => events.stopResolved(event)),
          environmentNeeded: heard((event) => events.environmentNeeded(event)),
          environmentReleased: heard((event) => events.environmentReleased(event)),
        },
      },
      runEndings: { steering: hearing(endings), engineering: hearing(ofEngineering) },
    });
    const defects = createDefects({ ...orders, moment });
    const publish = createPublish({
      ...deps,
      authorize,
      definitionContent: content,
      publishActivity: {
        engineering: {
          request(request) {
            witness.publishes(request);
            return asked(`request ${request.attempt}/${request.request}`, () =>
              publishing.request(request),
            );
          },
          state: (request) => asked(`state ${request.attempt}`, () => publishing.state(request)),
        },
      },
      moment,
    });
    return {
      ...work,
      publish,
      leave,
      deliver,
      nativeAnswers: createNativeAnswers(deps),
      ...createRunOrders(orders),
      stopActs: createStopActs({ ...orders, definitionContent, moment }),
      compare: createCompareQueues({
        ...deps,
        quotas,
        moment,
        modelQueue: queues,
        definitionContent,
        elapsed: () => clock.elapsed(),
      }),
      /** Told by the loop of what it gives up. */
      giveUp: async (failure: Parameters<typeof defects>[0]) => {
        await defects(failure);
        leave.giveUp(failure);
      },
      ...createParticipation(orders),
      runs,
      records,
      supervisors,
      cease,
      accept,
      recover: () => recover({ runs, sessions, folders }),
      provideEnvironment: createProvideEnvironment(deps),
      retryQuota: createRetryQuota({ ...deps, quotas, operatingCondition: condition }),
      /** Does what is due once, as the loop does. Answers when to ask again. `null`: nothing is due. */
      look: async (signal = new AbortController().signal) => {
        const [object] = work.objects();
        if (object === undefined) return null;
        return (await work.plan(object).due[0]!.run(signal))?.waitSeconds;
      },
      mark: () => work.plan("run/r1/0").due[0]?.mark,
    };
  }

  const run = () => kept.runs.get("r1")!;
  return {
    clock,
    kept,
    authorization,
    condition,
    definitionContent,
    modelQueue,
    engineering,
    publishing,
    steering,
    ofEngineering,
    images,
    sandboxes,
    operation,
    situation,
    materials,
    startUnit,
    calls,
    during,
    log: logged,
    granting,
    grants,
    harnessSettings,
    files,
    machine,
    commands,
    unknownModels,
    witness,
    points,
    course,
    bell,
    alarms,
    disk,
    controller,
    run,
    occurrence: () => run().occurrences[0]!,
    set: (change: Partial<Run>) => void kept.runs.set("r1", { ...run(), ...change }),
  };
}
export type Place = ReturnType<typeof preparing>;
