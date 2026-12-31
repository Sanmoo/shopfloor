import { sampleDefinition } from "@factory/definition/api-test/definition-content";
import { scenarios } from "@factory/shared/scenarios";
import { expect, type TestContext, vi } from "vitest";
import { sampleOutcomes } from "../../api-test/publish-activity.ts";
import type { Level, Stop } from "../../src/api/types.ts";
import { agentMachine, diskFiles } from "../doubles/agent-machine.ts";
import { requestOf } from "../request.ts";
import { executionFor } from "./execution.ts";

async function begin(t: TestContext) {
  const place = await executionFor(t, ({ directory }) => {
    const work = async () => {
      place.change.commitIn(e1().sandbox!.resource!, { "a.ts": "of the agent" });
    };
    const output = { title: "A title", body: "A body", alerts: ["Look."] };
    return agentMachine(() => [{ act: work }, { deliver: output }], {
      files: diskFiles,
      directory,
    }).agents();
  });
  place.definitionContent.keep(sampleDefinition());
  place.definitionContent.apply(sampleDefinition().version);
  const e1 = () => place.runs.find("r1")!;
  return {
    ...place,
    e1,
    /** The last request came to that, and Execution hears of it. */
    async becomes(kind: keyof typeof sampleOutcomes) {
      const { unit, run, position, attempt } = place.publishing.requests.at(-1)!;
      const activity = { unit, run, position, attempt };
      const answer = place.publishing.change(activity, sampleOutcomes[kind]);
      await place.module().nativeAnswers.published({ ...activity, answer });
    },
    act: (name: string) => ({ run: "r1", stop: (e1().stops[0] as Stop).stop, act: name }),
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
const asked = async (world: World, last: object) => {
  await inTime(world, () => expect(world.publishing.requests.at(-1)).toMatchObject(last));
};
const resolved = { kind: "done", remaining: [] };

scenarios(import.meta.filename, begin, {
  "que o resultado de um agente foi aceito na Execução do processo E1, com uma versão do código":
    async (world) => {
      const { module, publishing } = world;
      module().start();
      await module().workRuns.implement({ ...requestOf("r1", "u1"), allocation: "a1" });
      await inTime(world, () => expect(publishing.requests).toHaveLength(1));
    },
  "a Factory pede para publicar a versão aceita, com o título e o texto que o agente escreveu":
    async (world) => {
      const { version } = world.e1().occurrences[0]!.result!;
      expect(version).toBe("c2");
      await asked(world, { attempt: 1, request: 1, version, title: "A title", body: "A body" });
    },
  "Engenharia abre o PR": (world) => world.becomes("done"),
  "o GitHub não responde a Engenharia": (world) => world.becomes("uncertain"),
  "Engenharia descobre que o PR foi aberto": (world) => world.becomes("done"),
  "Engenharia diz que já existe uma referência com o nome da branch": (world) =>
    world.becomes("held"),
  "o GitHub recusa o envio": (world) => world.becomes("refused"),
  "E1 chega ao fim, com os alertas do agente para o time ver": async (world) => {
    await inTime(world, () =>
      expect(world.e1()).toMatchObject({
        end: {
          position: "3",
          outcome: "complete",
          show: [{ kind: "alerts", alerts: ["Look."] }],
        },
        stops: [],
      }),
    );
  },
  "a Factory pediu para publicar uma vez": ({ publishing }) => {
    expect(publishing.requests).toHaveLength(1);
  },
  "E1 espera": async (world) => {
    await inTime(world, () =>
      expect(world.e1()).toMatchObject({
        occurrences: [{}, { waiting: { kind: "publication" }, isAttemptOpen: true }],
        stops: [],
        end: null,
      }),
    );
  },
  "o Controlador parte de novo": async ({ restart }) => (await restart()).start(),
  "passa uma hora": ({ clock }) => clock.advance(3_600_000),
  "as consultas de Engenharia ao GitHub acabam sem resposta": (world) =>
    world.becomes("unresolved"),
  "E1 para, com o motivo de Engenharia": async (world) => {
    const { answers } = world.publishing;
    const { fact } = answers.at(-1) as { fact: object };
    await inTime(world, () => expect(world.e1().stops).toMatchObject([{ causes: [{ fact }] }]));
  },
  "o time conserta e manda verificar de novo": async ({ module, act }) => {
    expect(await module().stopActs.checkAgain(act("act-1"))).toEqual(resolved);
  },
  "o time dá mais uma Tentativa": async ({ module, act }) => {
    expect(await module().stopActs.grantAttempt(act("act-2"))).toEqual(resolved);
  },
  "a Factory pede outra vez, na mesma Tentativa": (world) =>
    asked(world, { attempt: 1, request: 2 }),
  "a Factory pede outra vez, noutra Tentativa": (world) => asked(world, { attempt: 2, request: 3 }),
  "o time interrompe E1": ({ setLevel }) => setLevel(1, "interrupted"),
  "o time retoma E1": ({ setLevel }) => setLevel(2, "free"),
  "E1 não anda": async ({ clock, e1 }) => {
    await clock.advance(120_000);
    expect(e1()).toMatchObject({ occurrences: [{}, { result: null }], end: null });
  },
});
