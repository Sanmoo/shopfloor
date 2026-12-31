import { sampleDefinition } from "@factory/definition/api-test/definition-content";
import { scenarios } from "@factory/shared/scenarios";
import { expect, type TestContext, vi } from "vitest";
import type { AgentOrder } from "../../src/application/agent-port.ts";
import type { StopCode } from "../../src/api/types.ts";
import { right } from "../application/conducting.ts";
import { type AgentMachine, agentMachine, diskFiles } from "../doubles/agent-machine.ts";
import type { Move } from "../doubles/agent-script.ts";
import { profile } from "../invocation.ts";
import { requestOf } from "../request.ts";
import { executionFor } from "./execution.ts";

const other = { ...profile, model: "claude-sonnet-5-6" };

async function begin(t: TestContext) {
  const machines: AgentMachine[] = [];
  const born: AgentOrder[] = [];
  /** What the first agent does, once the test says it. The next ones deliver. */
  const first = Promise.withResolvers<readonly Move[]>();
  const place = await executionFor(t, ({ directory }) => {
    machines[0] ??= agentMachine(
      ({ order }) => {
        born.push(order);
        if (born.length > 1) return [{ deliver: right }];
        const moves: Move[] = [{ act: async () => void moves.push(...(await first.promise)) }];
        return moves;
      },
      { files: diskFiles, directory },
    );
    return machines[0].agents();
  });
  place.giveSlots();
  place.definitionContent.keep(sampleDefinition());
  place.definitionContent.apply(sampleDefinition().version);
  const inspect = place.change.inspect.bind(place.change);
  const engineering = { isBroken: false };
  place.change.inspect = async (request) => {
    if (engineering.isBroken) throw new Error("It broke.");
    return await inspect(request);
  };
  const e1 = () => place.runs.find("r1")!;
  let acts = 0;
  return {
    ...place,
    born,
    engineering,
    e1,
    does: (next: readonly Move[]) => first.resolve(next),
    alive: () => [...machines[0]!.processes.values()].filter(({ isAlive }) => isAlive),
    /** What the last act got. */
    answer: undefined as object | undefined,
    /** Every stop so far, whatever became of it. */
    seen: [] as string[],
    /** What an act needs to say of the only stop that is open. */
    on: () => ({ run: "r1", stop: e1().stops[0]!.stop, act: `act-${++acts}` }),
  };
}
type World = Awaited<ReturnType<typeof begin>>;

/** `ms`: how much time passes between two looks. */
const inTime = ({ clock }: World, isSo: () => void, ms = 250) =>
  vi.waitFor(
    async () => {
      await clock.advance(ms);
      isSo();
    },
    { timeout: 8000, interval: 5 },
  );
/** The first failure and the five repetitions take 21 minutes. */
const stopsFor = async (world: World, code: StopCode, ms?: number) => {
  await inTime(
    world,
    () => expect(world.e1().stops).toMatchObject([{ position: "0", causes: [{ code }] }]),
    ms,
  );
  world.seen.push(world.e1().stops[0]!.stop);
};
const accepted = async (world: World) => {
  await inTime(world, () => expect(world.e1().occurrences[0]!.result).not.toBeNull());
  expect(world.e1()).toMatchObject({ stops: [], resolvedStops: world.seen });
};

scenarios(import.meta.filename, begin, {
  "que um agente trabalha na Execução do processo E1": async ({ module, born }) => {
    module().start();
    await module().workRuns.implement({ ...requestOf("r1", "u1"), allocation: "a1" });
    await vi.waitFor(() => expect(born).toHaveLength(1), { timeout: 8000 });
  },
  "que Engenharia quebra a cada pergunta": ({ engineering }) => {
    engineering.isBroken = true;
  },
  "que Engenharia não alcança a Sandbox": ({ change, e1 }) => {
    change.silent.add(e1().sandbox!.resource!);
  },
  "o tempo da atividade acaba": async ({ clock }) => {
    for (let minutes = 0; minutes < 91; minutes++) await clock.advance(60_000);
  },
  "o agente entrega um resultado certo": ({ does }) => does([{ deliver: right }]),
  "o modelo do agente falha, e não há outro na fila": ({ does }) =>
    does([{ fail: "transient", text: "overloaded" }]),
  "E1 para, porque o tempo da atividade acabou": (world) => stopsFor(world, "time-exhausted"),
  "E1 para, por um defeito da Factory": (world) => stopsFor(world, "internal-failure", 10_000),
  "E1 para outra vez, com outra Parada": async (world) => {
    await stopsFor(world, "internal-failure", 10_000);
    expect(new Set(world.seen).size).toBe(2);
  },
  "E1 para, com o trabalho em risco": (world) => stopsFor(world, "not-preserved"),
  "E1 para, porque nenhum modelo da fila respondeu": (world) => stopsFor(world, "queue-exhausted"),
  "o time manda prosseguir sem dar mais tempo": async (world) => {
    world.answer = await world.module().stopActs.proceed(world.on());
  },
  "ele lê que falta tempo da atividade, e nada muda": ({ answer, e1, seen }) => {
    expect(answer).toEqual({ kind: "no-balance", lacking: ["occurrence-time"] });
    expect(e1().stops).toMatchObject([{ stop: seen[0], causes: [{ code: "time-exhausted" }] }]);
  },
  "o time dá mais tempo e manda prosseguir": async ({ module, on }) => {
    const { stopActs } = module();
    const raised = await stopActs.setLimit({ ...on(), limit: "minutes", value: 120 });
    expect(raised).toEqual({ kind: "done", remaining: ["time-exhausted"] });
    expect(await stopActs.proceed(on())).toEqual({ kind: "done", remaining: [] });
  },
  "outro agente continua, na mesma Tentativa": async (world) => {
    await inTime(world, () => expect(world.born).toHaveLength(2));
    expect(world.e1().occurrences[0]).toMatchObject({ attempt: 1, limits: { minutes: 120 } });
  },
  "o resultado dele é aceito": accepted,
  "nenhum agente está vivo": async (world) => {
    await inTime(world, () => expect(world.alive()).toEqual([]));
  },
  "o time manda verificar de novo": async ({ module, on }) => {
    const answer = await module().stopActs.checkAgain(on());
    expect(answer).toEqual({ kind: "done", remaining: [] });
  },
  "Engenharia deixa de quebrar, e o Controlador parte de novo": async (world) => {
    world.engineering.isBroken = false;
    (await world.restart()).start();
  },
  "o que o primeiro agente entregou é aceito, sem ninguém pedir": async (world) => {
    await accepted(world);
    expect(world.born).toHaveLength(1);
  },
  "a Instalação começa a parar": async ({ stop, module }) => {
    await stop();
    await module().installationChanges.changed();
  },
  "Engenharia volta a alcançar a Sandbox, e o time manda verificar de novo": async (world) => {
    world.change.silent.clear();
    const answer = await world.module().stopActs.checkAgain(world.on());
    expect(answer).toEqual({ kind: "done", remaining: ["not-preserved"] });
  },
  "o trabalho está a salvo, e nada mais anda": async (world) => {
    await inTime(world, () => expect(world.e1().stops).toEqual([]));
    await world.clock.advance(120_000);
    expect(world.e1().occurrences).toMatchObject([
      { result: null, delivery: { judgement: { kind: "approved" } } },
    ]);
  },
  "a Instalação parte de novo": async ({ restart }) => {
    const next = await restart();
    await next.installationChanges.changed();
    next.start();
  },
  "o time aplica uma Definição com outra fila": ({ modelQueue }) => {
    modelQueue.queues = { builder: [other], "spec-reviewer": [other] };
  },
  "outro agente começa, com o modelo da fila nova, sem ninguém pedir": async (world) => {
    await inTime(world, () => expect(world.born).toHaveLength(2), 5000);
    expect(world.born[1]!.profile.profile).toEqual(other);
    expect(world.e1()).toMatchObject({ resolvedStops: world.seen });
  },
});
