import { sampleDefinition } from "@factory/definition/api-test/definition-content";
import { scenarios } from "@factory/shared/scenarios";
import { expect, type TestContext, vi } from "vitest";
import type { TurnMessage } from "../../src/application/agent-port.ts";
import type { Level } from "../../src/api/types.ts";
import { right } from "../application/conducting.ts";
import { type AgentMachine, agentMachine, diskFiles } from "../doubles/agent-machine.ts";
import { requestOf } from "../request.ts";
import { executionFor } from "./execution.ts";

async function begin(t: TestContext) {
  const machines: AgentMachine[] = [];
  /** What the agents were told in each turn. */
  const heard: TurnMessage[] = [];
  /** What the agent does in a turn before it delivers, once the test says it. */
  const works = [Promise.withResolvers<() => void>(), Promise.withResolvers<() => void>()];
  const place = await executionFor(t, ({ directory }) => {
    machines[0] ??= agentMachine(
      ({ message, number }) => {
        heard.push(message);
        return [{ act: async () => (await works[number - 1]!.promise)() }, { deliver: right }];
      },
      { files: diskFiles, directory },
    );
    return machines[0].agents();
  });
  place.definitionContent.keep(sampleDefinition());
  place.definitionContent.apply(sampleDefinition().version);
  const { change } = place;
  const inspect = change.inspect.bind(change);
  /** How many times Engineering was asked, and until when it does not answer. */
  const engineering = { asked: 0, answer: Promise.withResolvers<void>() };
  engineering.answer.resolve();
  change.inspect = async (request) => {
    engineering.asked += 1;
    await engineering.answer.promise;
    return await inspect(request);
  };
  const e1 = () => place.runs.find("r1")!;
  let turn = 0;
  return {
    ...place,
    heard,
    engineering,
    e1,
    sandbox: () => e1().sandbox!.resource!,
    /** `work`: in the sandbox, before the delivery. */
    deliver(work: () => void) {
      works[turn++]!.resolve(work);
    },
    alive: () => [...machines[0]!.processes.values()].filter(({ isAlive }) => isAlive),
    setLevel: async (version: number, level: Level) => {
      const order = { run: "r1", version, level };
      expect(await place.module().runControl.setLevel(order)).toEqual({ kind: "set" });
    },
  };
}
type World = Awaited<ReturnType<typeof begin>>;

const inTime = ({ clock }: World, isSo: () => void) =>
  vi.waitFor(
    async () => {
      await clock.advance(250);
      isSo();
    },
    { timeout: 8000, interval: 5 },
  );
const work = ({ change, sandbox }: World, isAlone?: boolean) =>
  change.commitIn(sandbox(), { "a.ts": "of the agent" }, isAlone);

scenarios(import.meta.filename, begin, {
  "que um agente trabalha na Execução do processo E1": async ({ module, heard }) => {
    module().start();
    await module().workRuns.implement({ ...requestOf("r1", "u1"), allocation: "a1" });
    await vi.waitFor(() => expect(heard).toHaveLength(1), { timeout: 8000 });
  },
  "que Engenharia demora a responder": ({ engineering }) => {
    engineering.answer = Promise.withResolvers();
  },
  "ele entrega um resultado certo, com o código num commit": async (world) => {
    world.deliver(() => work(world));
    await inTime(world, () => expect(world.engineering.asked).toBeGreaterThan(0));
  },
  "ele entrega um resultado certo, sem mudar o código": (world) => world.deliver(() => undefined),
  "ele entrega um resultado certo, com um arquivo fora do commit": (world) =>
    world.deliver(() =>
      world.change.sandboxes.get(world.sandbox())!.set("/workspace/checkout/b.ts", "new"),
    ),
  "ele entrega um resultado certo, com um histórico que não é o do código recebido": (world) =>
    world.deliver(() => work(world, true)),
  "Engenharia responde": ({ engineering }) => engineering.answer.resolve(),
  "o resultado é aceito, com a versão do código": async (world) => {
    await inTime(world, () =>
      expect(world.e1().occurrences[0]!.result).toMatchObject({ output: right, version: "c2" }),
    );
    expect(world.e1().decisions).toEqual([{ position: "1", case: "otherwise" }]);
  },
  "nenhum agente está vivo": ({ alive, accessGrants }) => {
    expect(alive()).toEqual([]);
    expect([...accessGrants.granted]).toEqual([]);
  },
  "falta publicar": ({ e1 }) => {
    expect(e1()).toMatchObject({ occurrences: [{}, { step: "publish", result: null }], end: null });
  },
  "E1 chega ao fim que pede a intervenção do time, com o motivo que o agente deu": async (
    world,
  ) => {
    await inTime(world, () =>
      expect(world.e1().end).toEqual({
        position: "1/c0/0",
        outcome: "needsIntervention",
        show: [{ kind: "text", title: "Por que nada mudou", text: "Why." }],
      }),
    );
  },
  "ele lê que o arquivo ficou de fora": async (world) => {
    await inTime(world, () => expect(world.heard).toHaveLength(2));
    expect(world.heard[1]).toMatchObject({
      kind: "correct",
      text: expect.stringContaining("b.ts") as string,
    });
  },
  "só um agente trabalhou": ({ e1 }) => {
    expect(e1().invocations).toHaveLength(1);
  },
  "E1 abre uma Parada, com o motivo de Engenharia": async (world) => {
    await inTime(world, () =>
      expect(world.e1().stops).toMatchObject([
        {
          causes: [
            {
              code: "failed",
              fact: {
                code: "unrelated-history",
                text: "o histórico não corresponde ao que foi entregue",
              },
            },
          ],
        },
      ]),
    );
    expect(world.e1().occurrences[0]!.result).toBeNull();
  },
  "ninguém volta àquela Sandbox": async (world) => {
    await inTime(world, () => expect(world.e1().sandbox).toBeNull());
    await world.clock.advance(120_000);
    const { invocations } = world.e1();
    expect(invocations).toHaveLength(1);
    expect(world.sandboxes.released).toEqual(new Set([invocations[0]!.sandbox]));
  },
  "o Controlador cai e parte de novo": async ({ restart, engineering }) => {
    const next = await restart();
    engineering.answer.resolve();
    next.start();
  },
  "o time interrompe E1": ({ setLevel }) => setLevel(1, "interrupted"),
  "o time retoma E1": ({ setLevel }) => setLevel(2, "free"),
  "nenhum resultado é aceito": async (world) => {
    await inTime(world, () => expect(world.e1().invocations[0]!.commands).toBe("stopped"));
    await world.clock.advance(120_000);
    expect(world.e1().occurrences).toMatchObject([{ result: null, delivery: { judgement: null } }]);
  },
});
