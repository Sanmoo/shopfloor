import { sampleDefinition } from "@factory/definition/api-test/definition-content";
import { scenarios } from "@factory/shared/scenarios";
import { expect, type TestContext, vi } from "vitest";
import type { Level } from "../../src/api/types.ts";
import type { AgentOrder } from "../../src/application/agent-port.ts";
import { agentMachine, diskFiles } from "../doubles/agent-machine.ts";
import { requestOf } from "../request.ts";
import { executionFor } from "./execution.ts";

const file = "/workspace/checkout/a.ts";

async function begin(t: TestContext) {
  const born: AgentOrder[] = [];
  const worked = Promise.withResolvers<void>();
  const e1 = () => place.runs.find("r1")!;
  const place = await executionFor(t, ({ directory }) => {
    const change = async () => {
      place.change.sandboxes.get(e1().sandbox!.resource!)!.set(file, "of the agent");
      worked.resolve();
    };
    return agentMachine(
      ({ order }) =>
        born.push(order) === 1 ? [{ act: change }, { hang: true }] : [{ hang: true }],
      { files: diskFiles, directory },
    ).agents();
  });
  place.giveSlots();
  place.definitionContent.keep(sampleDefinition());
  place.definitionContent.apply(sampleDefinition().version);
  const saved = Promise.withResolvers<void>();
  const late = { isLate: false, isBroken: false };
  const save = place.change.preserve.bind(place.change);
  const preserve = vi.spyOn(place.change, "preserve").mockImplementation(async (request) => {
    if (late.isLate) await saved.promise;
    if (late.isBroken) throw new Error("It broke on purpose.");
    return await save(request);
  });
  let acts = 0;
  return {
    ...place,
    born,
    worked,
    saved,
    late,
    preserve,
    e1,
    on: () => ({ run: "r1", stop: e1().stops[0]!.stop, act: `act-${++acts}` }),
    setLevel: async (version: number, level: Level) => {
      const order = { run: "r1", version, level };
      expect(await place.module().runControl.setLevel(order)).toEqual({ kind: "set" });
    },
  };
}
type World = Awaited<ReturnType<typeof begin>>;

/** The agent that stopped takes a while to be proved gone. */
const inTime = ({ clock }: World, isSo: () => void, step = 250) =>
  vi.waitFor(
    async () => {
      await clock.advance(step);
      isSo();
    },
    { timeout: 8000, interval: 5 },
  );
const givesBack = async (world: World) => {
  await inTime(world, () => expect(world.e1().allocation).toBeNull());
  expect(world.e1()).toMatchObject({ sandbox: null, stops: [] });
  await inTime(world, () => expect(world.steering.known("r1").released).toEqual(["a1"]));
  expect(world.sandboxes.released.size).toBe(1);
};

const checkAgain = async ({ module, on }: World) =>
  expect(await module().stopActs.checkAgain(on())).toEqual({
    kind: "done",
    remaining: ["not-preserved"],
  });

scenarios(import.meta.filename, begin, {
  "que um agente mudou o código na Execução do processo E1, sem fazer um commit": async ({
    module,
    worked,
  }) => {
    module().start();
    await module().workRuns.implement({ ...requestOf("r1", "u1"), allocation: "a1" });
    await worked.promise;
  },
  "que a Engenharia demora a guardar": ({ late }) => {
    late.isLate = true;
  },
  "que a Engenharia não alcança a Sandbox": ({ change, e1 }) => {
    change.silent.add(e1().sandbox!.resource!);
  },
  "o time interrompe E1": ({ setLevel }) => setLevel(1, "interrupted"),
  "o time retoma E1": ({ setLevel }) => setLevel(2, "free"),
  "a Instalação começa a parar": async ({ stop, module }) => {
    await stop();
    await module().installationChanges.changed();
  },
  "a Engenharia começa a guardar": async (world) => {
    await inTime(world, () => expect(world.preserve).toHaveBeenCalledOnce());
  },
  "a Engenharia termina": ({ saved }) => saved.resolve(),
  "o trabalho do agente está guardado, e E1 devolve a Vaga": async (world) => {
    await givesBack(world);
    const [resource] = world.sandboxes.released;
    expect(world.change.isAtRisk(resource!)).toBe(false);
  },
  "nenhum agente volta àquela Sandbox": async ({ clock, born, e1 }) => {
    await clock.advance(120_000);
    expect(born).toHaveLength(1);
    expect(e1()).toMatchObject({ allocation: "a1", need: null });
  },
  "outro agente continua noutra Sandbox, na mesma Tentativa, com o código de onde o primeiro parou":
    async (world) => {
      await inTime(world, () => expect(world.born).toHaveLength(2));
      const { sandbox, invocations, occurrences } = world.e1();
      expect(invocations[0]!.sandbox).not.toBe(sandbox!.resource);
      expect(world.change.sandboxes.get(sandbox!.resource!)!.get(file)).toBe("of the agent");
      expect(occurrences).toMatchObject([{ attempt: 1, isAttemptOpen: true }]);
    },
  "E1 para, com o trabalho em risco, e segura a Sandbox e a Vaga": async (world) => {
    await inTime(world, () =>
      expect(world.e1().stops).toMatchObject([
        { causes: [{ code: "not-preserved", acts: ["checkAgain", "continueFromSafePoint"] }] },
      ]),
    );
    await world.clock.advance(120_000);
    expect(world.e1()).toMatchObject({ allocation: "a1", sandbox: { isLost: false } });
    expect(world.sandboxes.released.size).toBe(0);
  },
  "a Engenharia volta a alcançar a Sandbox, e o time manda verificar de novo": async (world) => {
    world.change.silent.clear();
    await checkAgain(world);
  },
  "a Sandbox volta a responder, e ninguém manda nada": async ({ change, module }) => {
    change.silent.clear();
    await module().resourceChanges.changed({ owner: { type: "work", unit: "u1" } });
  },
  "que a Engenharia quebra ao guardar": ({ late }) => {
    late.isBroken = true;
  },
  "E1 para, com o defeito da Factory, e segura a Sandbox e a Vaga": async (world) => {
    const fact = { text: "um defeito da Factory impediu de guardar o progresso" };
    const cause = { code: "not-preserved", fact, acts: ["checkAgain"] };
    // It is asked again for some minutes.
    const isStopped = () => expect(world.e1().stops).toMatchObject([{ causes: [cause] }]);
    await inTime(world, isStopped, 10_000);
    expect(world.preserve).toHaveBeenCalledTimes(6);
    expect(world.e1()).toMatchObject({ allocation: "a1", sandbox: { isLost: false } });
    expect(world.sandboxes.released.size).toBe(0);
  },
  "a Engenharia volta a funcionar, e o time manda verificar de novo": async (world) => {
    world.late.isBroken = false;
    await checkAgain(world);
  },
  "o time abre mão do trabalho, e manda continuar do último ponto seguro": async (world) => {
    world.preserve.mockClear();
    const answer = await world.module().stopActs.continueFromSafePoint(world.on());
    expect(answer).toEqual({ kind: "done", remaining: [] });
  },
  "E1 devolve a Vaga, sem ninguém tentar guardar outra vez": async (world) => {
    await givesBack(world);
    expect(world.preserve).not.toHaveBeenCalled();
  },
});
