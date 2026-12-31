import { sampleDefinition } from "@factory/definition/api-test/definition-content";
import { scenarios } from "@factory/shared/scenarios";
import { expect, type TestContext, vi } from "vitest";
import { right } from "../application/conducting.ts";
import { type AgentMachine, agentMachine, diskFiles } from "../doubles/agent-machine.ts";
import type { Move } from "../doubles/agent-script.ts";
import { requestOf } from "../request.ts";
import { executionFor } from "./execution.ts";

const numbers = [8, 9, 10, 11] as const;

async function begin(t: TestContext) {
  const machines: AgentMachine[] = [];
  const born: string[] = [];
  const next = Promise.withResolvers<void>();
  /** How many of the next readings of the machine about the agent of E10 throw. */
  const machine = { failures: 0 };
  const isOfE10 = (invocation: string) =>
    place.runs.find("r10")?.invocations.some(({ id }) => id === invocation);
  const place = await executionFor(t, ({ directory }) => {
    machines[0] ??= agentMachine(
      ({ order: { run } }) => {
        born.push(run);
        const last: Move =
          run === "r11" ? { fail: "request", text: "refused" } : { deliver: right };
        const commit = async () => {
          await next.promise;
          const { resource } = place.runs.find(run)!.sandbox!;
          place.change.commitIn(resource!, { "a.ts": `of ${run}` });
        };
        return [{ act: commit }, last];
      },
      { files: diskFiles, directory },
    );
    const agents = machines[0].agents();
    const read: typeof agents.processes.read = async (invocation, identity) => {
      if (machine.failures > 0 && isOfE10(invocation)) {
        machine.failures -= 1;
        throw new Error("The machine broke.");
      }
      return await agents.processes.read(invocation, identity);
    };
    return { ...agents, processes: { ...agents.processes, read } };
  });
  place.definitionContent.keep(sampleDefinition());
  place.definitionContent.apply(sampleDefinition().version);
  const inspect = place.change.inspect.bind(place.change);
  const engineering = { isBroken: false };
  place.change.inspect = async (request) => {
    if (engineering.isBroken && request.run === "r8") throw new Error("Engineering broke.");
    return await inspect(request);
  };
  return {
    ...place,
    born,
    machine,
    engineering,
    deliver: () => next.resolve(),
    /** The stops of E8 so far. */
    seen: [] as string[],
    alive: () => [...machines[0]!.processes.values()].filter(({ isAlive }) => isAlive),
    run: (number: number) => place.runs.find(`r${number}`)!,
  };
}
type World = Awaited<ReturnType<typeof begin>>;

/** To give up takes 21 minutes, and most of them only pass. */
const inTime = ({ clock }: World, isSo: () => void | Promise<void>, ms = 30_000) =>
  vi.waitFor(
    async () => {
      await clock.advance(ms);
      await isSo();
    },
    { timeout: 8000, interval: 5 },
  );
const failuresOf = async ({ module }: World) => (await module().executionFailures.list()).failures;
const isAccepted = (world: World, number: number) =>
  expect(world.run(number).occurrences).toMatchObject([
    { step: "build", attempt: 1, result: { output: right } },
    { step: "publish" },
  ]);
/** The stop opens, and then the agent, which nobody is going to answer, is ended. */
async function stopsAgain(world: World) {
  const details = { kind: "operation", operation: "accept-result", times: 6 };
  await inTime(world, async () =>
    expect(await world.module().runSituation.read({ run: "r8" })).toMatchObject({
      occurrences: [{ state: "stopped", delay: null }],
      stops: [{ position: "0", causes: [{ code: "internal-failure", details }] }],
    }),
  );
  expect(world.alive()).toEqual([]);
  world.seen.push(world.run(8).stops[0]!.stop);
}

scenarios(import.meta.filename, begin, {
  "que um agente trabalha em cada uma das Execuções do processo E8, E9, E10 e E11": async (
    world,
  ) => {
    const { module, born } = world;
    module().start();
    for (const number of numbers) {
      const request = requestOf(`r${number}`, `u${number}`);
      await module().workRuns.implement({ ...request, allocation: `a${number}` });
    }
    await inTime(world, () => expect(born).toHaveLength(numbers.length), 250);
  },
  "que a Engenharia quebra toda vez que confere o trabalho de E8": ({ engineering }) => {
    engineering.isBroken = true;
  },
  "que a Factory quebra, seis vezes seguidas, ao encerrar o agente de E10": ({ machine }) => {
    machine.failures = 6;
  },
  "que Condução quebra, sete vezes seguidas, ao ouvir que E11 parou": ({ steering }) => {
    const listen = steering.stopOpened.bind(steering);
    let failures = 7;
    steering.stopOpened = async (event) => {
      if (event.run === "r11" && failures-- > 0) throw new Error("Steering broke.");
      return await listen(event);
    };
  },
  "os agentes de E8, E9 e E10 entregam um resultado certo, e o modelo recusa o pedido do de E11": ({
    deliver,
  }) => deliver(),
  "o resultado de E9 é aceito em menos de um minuto, e o PR dele, pedido": async (world) => {
    const before = world.clock.elapsed();
    await inTime(world, () => isAccepted(world, 9), 250);
    await inTime(
      world,
      () => expect(world.publishing.requests).toMatchObject([{ run: "r9" }]),
      250,
    );
    expect(world.clock.elapsed() - before).toBeLessThan(60_000);
  },
  "o time vê o defeito que segura o agente de E10, sem nenhuma Parada": async (world) => {
    const { id } = world.run(10).invocations[0]!;
    const object = `invocation/${id}`;
    await inTime(world, async () => {
      const found = (await failuresOf(world)).filter((each) => each.object === object);
      expect(found).toMatchObject([
        { operation: "cease", times: 6, message: "Error: The machine broke.", exhausted: true },
      ]);
    });
    expect(world.run(10)).toMatchObject({ stops: [], occurrences: [{ result: null }] });
  },
  "a Factory encerra o agente de E10 na sétima vez, e aceita o resultado dele": async (world) => {
    await inTime(world, () => isAccepted(world, 10));
    expect(world.machine.failures).toBe(0);
  },
  "E8 para, por um defeito da Factory, e o time vê o erro e quantas vezes ele aconteceu": async (
    world,
  ) => {
    await stopsAgain(world);
    const object = "run/r8/0";
    const found = (await failuresOf(world)).filter((each) => each.object === object);
    expect(found).toMatchObject([
      { operation: "accept", times: 6, message: "Error: Engineering broke.", exhausted: true },
    ]);
  },
  "o time manda verificar E8 de novo": async ({ module, seen }) => {
    const act = { run: "r8", stop: seen[0]!, act: "act-1" };
    expect(await module().stopActs.checkAgain(act)).toEqual({ kind: "done", remaining: [] });
  },
  "E8 para outra vez, com outra Parada": async (world) => {
    await stopsAgain(world);
    expect(new Set(world.seen).size).toBe(2);
  },
  "Engenharia deixa de quebrar, e o Controlador parte de novo": async (world) => {
    world.engineering.isBroken = false;
    (await world.restart()).start();
  },
  "o que o primeiro agente de E8 entregou é aceito, sem ninguém pedir": async (world) => {
    await inTime(world, () => isAccepted(world, 8), 250);
    expect(world.run(8)).toMatchObject({ stops: [], resolvedStops: world.seen });
    expect(world.born).toHaveLength(numbers.length);
  },
  "Condução ouve que E11 parou e, só depois, que a Vaga dela voltou": async (world) => {
    const heard = () => world.steering.received.filter(({ run }) => run === "r11");
    await inTime(world, () => expect(heard()).toHaveLength(2));
    expect(heard()).toMatchObject([
      { number: 1, kind: "stopOpened", stop: { causes: [{ code: "failed" }] } },
      { number: 2, kind: "environmentReleased", allocation: "a11" },
    ]);
    expect(world.run(11).stops).toEqual(world.steering.known("r11").stops);
  },
  "o time não vê mais nenhum defeito": async (world) => {
    const nothing = { kind: "read", failures: [], unconfirmed: [], unreadable: [] };
    await inTime(world, async () =>
      expect(await world.module().executionFailures.list()).toEqual(nothing),
    );
  },
});
