import { operatingConditionStandIn } from "@factory/administration/api-test/operating-condition";
import {
  definitionContentStandIn,
  sampleDefinition,
} from "@factory/definition/api-test/definition-content";
import { modelQueueStandIn } from "@factory/definition/api-test/model-queue";
import { imagesStandIn } from "@factory/resources/api-test/images";
import { sandboxOperationStandIn } from "@factory/resources/api-test/sandbox-operation";
import { sandboxSituationStandIn } from "@factory/resources/api-test/sandbox-situation";
import { sandboxesStandIn } from "@factory/resources/api-test/sandboxes";
import { textOf } from "@factory/shared/clock";
import { controlledClock } from "@factory/shared/controlled-clock";
import { advanceAuthorizationStandIn } from "../../api-test/advance-authorization.ts";
import { changeAroundActivityStandIn } from "../../api-test/change-around-activity.ts";
import { createParticipation } from "../../src/application/participation.ts";
import { createProvideEnvironment } from "../../src/application/provide-environment.ts";
import { createRunOrders } from "../../src/application/run-orders.ts";
import { createWork } from "../../src/application/work.ts";
import type { Run } from "../../src/domain/run.ts";
import { materialsInMemory } from "../doubles/materials.ts";
import { nothing, recordsInMemory } from "../doubles/records.ts";
import { endless, reach, type Writes } from "../doubles/writes.ts";
import { profile } from "../invocation.ts";
import { started } from "../started.ts";

export const start = "2026-12-30T10:00:00.000Z";
export const definition = sampleDefinition();

/** `r1` at 10:00, with an allocation, everything that it needs from outside, and what outlives a Controller. */
export function preparing(change: Partial<Run> = {}) {
  const clock = controlledClock(start);
  const kept = nothing();
  kept.runs.set("r1", { ...started, allocation: "a1", ...change });
  const authorization = advanceAuthorizationStandIn();
  authorization.units.set("u1", { run: "r1", answer: { kind: "yes" } });
  const condition = operatingConditionStandIn();
  const definitionContent = definitionContentStandIn();
  definitionContent.keep(definition);
  const modelQueue = modelQueueStandIn();
  modelQueue.queues = { builder: [profile], "spec-reviewer": [profile] };
  const engineering = changeAroundActivityStandIn();
  engineering.commits.set("c1", { "a.ts": "one" });
  engineering.declarations.set("c1", { Dockerfile: "FROM debian:13" });
  engineering.target = "c1";
  const images = imagesStandIn();
  const sandboxes = sandboxesStandIn();
  const operation = sandboxOperationStandIn(async () => ({ exitCode: 0 }));
  const situation = sandboxSituationStandIn();
  const materials = materialsInMemory();
  /** What was asked of who prepares something outside, with the identity of each request. */
  const calls: string[] = [];
  /** Happens while the call with that text is answered, or while the `definition` or the `queue of` an agent is read. */
  const during = new Map<string, () => void | Promise<void>>();
  const log: object[] = [];
  let ids = 0;

  /** The sandbox runs, and answers. */
  function offer(resource: string) {
    if (situation.situations.has(resource)) return;
    operation.open(resource);
    situation.situations.set(resource, { kind: "alive" });
  }
  if (change.sandbox?.resource) offer(change.sandbox.resource);

  /** The first attempt got the code, in a sandbox that is not there any more. */
  async function startUnit() {
    const first = { unit: "u1", run: "r1", position: "0", attempt: 1 };
    await engineering.effectiveDeclaration({ ...first, request: 1 });
    await engineering.prepare({ ...first, sandbox: "sb0", mayModify: true });
  }

  /** A Controller, over what the last one left. `writes`: falls after some. Each call is one: it was made, and the answer may be lost. */
  function controller(writes: Writes = endless()) {
    const { runs, records } = recordsInMemory(kept, writes);
    async function asked<Answer>(name: string, call: () => Promise<Answer>): Promise<Answer> {
      reach(writes);
      calls.push(name);
      await during.get(name)?.();
      const answer = await call();
      writes.done += 1;
      return answer;
    }
    async function reading<Answer>(name: string, call: () => Promise<Answer>): Promise<Answer> {
      await during.get(name)?.();
      return await call();
    }
    const deps = {
      runs,
      operatingCondition: {
        check: (request: Parameters<typeof condition.check>[0]) =>
          asked(request.act, () => condition.check(request)),
      },
      newId: () => `id-${++ids}`,
      now: () => textOf(clock.now()),
      wake: () => undefined,
    };
    const orders = {
      ...deps,
      records,
      supervisors: new Map(),
      operatingCondition: condition,
      sandboxSituation: situation,
    };
    const work = createWork({
      ...deps,
      advanceAuthorization: {
        steering: {
          check: (request) => asked("authorization", () => authorization.check(request)),
        },
      },
      definitionContent: {
        ...definitionContent,
        read: (request) => reading("definition", () => definitionContent.read(request)),
      },
      modelQueue: {
        current: (request) =>
          reading(`queue of ${request.agent}`, () => modelQueue.current(request)),
      },
      changeAroundActivity: {
        engineering: {
          ...engineering,
          effectiveDeclaration: (request) =>
            asked(`declaration ${request.attempt}/${request.request}`, () =>
              engineering.effectiveDeclaration(request),
            ),
          prepare: (request) =>
            asked(`prepare ${request.attempt} ${request.sandbox}`, () =>
              engineering.prepare(request),
            ),
        },
      },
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
          asked(`put ${request.name} ${request.identity}`, () => operation.putContent(request)),
      },
      sandboxSituation: {
        read: (request) => situation.read(request),
        verify: (request) => asked("verify", () => situation.verify(request)),
      },
      materials: {
        assemble: (request) =>
          asked(`assemble ${request.run}/${request.folder}`, () => materials.assemble(request)),
      },
      log: (entry) => void log.push(entry),
    });
    return {
      ...work,
      ...createRunOrders(orders),
      ...createParticipation(orders),
      runs,
      provideEnvironment: createProvideEnvironment(deps),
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
    images,
    sandboxes,
    operation,
    situation,
    materials,
    startUnit,
    calls,
    during,
    log,
    controller,
    run,
    occurrence: () => run().occurrences[0]!,
    set: (change: Partial<Run>) => void kept.runs.set("r1", { ...run(), ...change }),
  };
}
export type Place = ReturnType<typeof preparing>;
