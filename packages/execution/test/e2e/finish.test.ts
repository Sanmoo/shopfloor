import { readdirSync } from "node:fs";
import { join } from "node:path";
import { sampleDefinition } from "@factory/definition/api-test/definition-content";
import { scenarios } from "@factory/shared/scenarios";
import { expect, type TestContext, vi } from "vitest";
import { sampleOutcomes } from "../../api-test/publish-activity.ts";
import type { Activity } from "../../src/domain/process.ts";
import { agentMachine, diskFiles } from "../doubles/agent-machine.ts";
import type { Move } from "../doubles/agent-script.ts";
import { requestOf } from "../request.ts";
import { executionFor } from "./execution.ts";

const file = "/workspace/checkout/a.ts";
const output = { title: "A title", body: "A body", alerts: ["Look."] };

async function begin(t: TestContext) {
  const script: { moves: readonly Move[] } = { moves: [{ hang: true }] };
  const born: string[] = [];
  const place = await executionFor(t, ({ directory }) =>
    agentMachine(
      ({ order }) => {
        born.push(order.invocation);
        // As Pi and the bridge do.
        diskFiles.write(join(directory, "harness", order.run, "pi", "state"), "x");
        return born.length === 1 ? script.moves : [{ hang: true }];
      },
      { files: diskFiles, directory },
    ).agents(),
  );
  place.giveSlots();
  // Of a run that goes on.
  diskFiles.write(join(place.directory, "harness", "r9", "pi", "state"), "x");
  const e1 = () => place.runs.find("r1")!;
  const starts = async (moves: readonly Move[], definition = sampleDefinition()) => {
    script.moves = moves;
    place.definitionContent.keep(definition);
    place.definitionContent.apply(definition.version);
    place.module().start();
    await place.module().workRuns.implement({ ...requestOf("r1", "u1"), allocation: "a1" });
  };
  return {
    ...place,
    born,
    e1,
    starts,
    /** In the sandbox of now. */
    edit: async () =>
      void place.change.sandboxes.get(e1().sandbox!.resource!)!.set(file, "of the agent"),
    commit: async () =>
      void place.change.commitIn(e1().sandbox!.resource!, { "a.ts": "of the agent" }),
    changed: Promise.withResolvers<void>(),
    heard: () => place.steering.received.filter(({ run }) => run === "r1"),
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
const says = { costMicroUsd: 10_000, say: "x" } as const;

/** Only one attempt for the agent. */
function onceOnly() {
  const definition = sampleDefinition();
  const { standard } = definition.processes;
  const [build, ...rest] = standard!.entries.implement as readonly [Activity, ...never[]];
  const only = { ...build, limits: { ...build.limits, attempts: 1 } };
  const process = { ...standard!, entries: { implement: [only, ...rest] } };
  return { ...definition, processes: { ...definition.processes, standard: process as never } };
}

scenarios(import.meta.filename, begin, {
  "que o resultado de um agente foi aceito na Execução do processo E1": async (world) => {
    await world.starts([says, { act: world.commit }, { deliver: output }]);
    await inTime(world, () => expect(world.publishing.requests).toHaveLength(1));
  },
  "a Engenharia abre o PR": async ({ publishing, module }) => {
    const { unit, run, position, attempt } = publishing.requests.at(-1)!;
    const activity = { unit, run, position, attempt };
    const answer = publishing.change(activity, sampleOutcomes.done);
    await module().nativeAnswers.published({ ...activity, answer });
  },
  "Condução ouve que a Vaga voltou e, depois, que E1 concluiu": async (world) => {
    const { endings, heard } = world;
    await inTime(world, () => expect(endings.steering.received).toHaveLength(1));
    expect(heard()).toMatchObject([{ number: 1, kind: "environmentReleased", allocation: "a1" }]);
    expect(endings.steering.received).toMatchObject([
      { unit: "u1", run: "r1", number: 2, kind: "concluded" },
    ]);
  },
  "Condução e Engenharia ouvem o fim uma vez só, com os alertas do agente e com o que E1 gastou":
    async (world) => {
      const { steering, engineering } = world.endings;
      await inTime(world, () => expect(engineering.received).toHaveLength(1));
      await world.clock.advance(120_000);
      expect(engineering.received).toEqual(steering.received);
      expect(steering.received).toMatchObject([
        {
          end: { outcome: "complete", show: [{ kind: "alerts", alerts: ["Look."] }] },
          // Two messages.
          spent: { costMicroUsd: 20_000, unknownMessages: 0 },
        },
      ]);
    },
  "dos agentes de E1 sobra só a Sessão": async (world) => {
    const { directory, database, e1 } = world;
    await inTime(world, () => expect(readdirSync(join(directory, "harness"))).toEqual(["r9"]));
    expect(readdirSync(join(directory, "agents"))).toEqual([]);
    expect(readdirSync(join(directory, "contents"))).toEqual([
      e1().occurrences[0]!.session!.digest,
    ]);
    expect(database.read.all("SELECT * FROM failures")).toEqual([]);
  },
  "a mesma Unidade começa outra Execução do processo": async ({ module }) => {
    const answer = await module().workRuns.implement(requestOf("r2", "u1"));
    expect(answer).toEqual({ kind: "accepted" });
  },

  "que um agente mudou o código em E1, sem fazer um commit": async (world) => {
    const { edit, changed, starts } = world;
    const change = async () => {
      await edit();
      changed.resolve();
    };
    await starts([{ act: change }, { hang: true }]);
    await changed.promise;
  },
  "que a Engenharia não alcança a Sandbox": ({ change, e1 }) => {
    change.silent.add(e1().sandbox!.resource!);
  },
  "Condução encerra E1": async ({ module }) => {
    const order = { run: "r1", version: 1, level: "ended" } as const;
    expect(await module().runControl.setLevel(order)).toEqual({ kind: "set" });
  },
  "Condução e Engenharia ouvem que E1 encerrou, e que a Vaga fica com o trabalho que ninguém guardou":
    async (world) => {
      const { steering, engineering } = world.endings;
      await inTime(world, () => expect(engineering.received).toHaveLength(1));
      await inTime(world, () => expect(steering.received).toEqual(engineering.received));
      const [resource] = world.sandboxes.released;
      const retained = {
        allocation: "a1",
        episode: `episode of ${resource}`,
        cause: { code: "sandbox-silent" },
      };
      expect(steering.received).toMatchObject([{ number: 1, kind: "ended", retained }]);
      const { runControl } = world.module();
      const late = await runControl.setLevel({ run: "r1", version: 2, level: "ended" });
      const { spent } = steering.received[0]!;
      expect(late).toEqual({ kind: "final", outcome: "ended", spent });
    },
  "ninguém ouve que a Vaga voltou": ({ heard }) => {
    expect(heard()).toEqual([]);
  },

  "que um agente entregou, na última Tentativa de E1": async (world) => {
    const { changed, edit, starts, publishing } = world;
    const wait = async () => {
      await edit();
      // Until Engineering cannot look at it.
      await changed.promise;
    };
    await starts([{ act: wait }, { deliver: output }], onceOnly());
    await inTime(world, () => expect(world.born).toHaveLength(1));
    await inTime(world, () => expect(world.e1().invocations[0]!.turns).toHaveLength(1));
    expect(publishing.requests).toEqual([]);
  },
  "Condução ouve que E1 parou, com o trabalho em risco": async (world) => {
    world.changed.resolve();
    await inTime(world, () =>
      expect(world.heard()).toMatchObject([
        { kind: "stopOpened", stop: { causes: [{ code: "not-preserved" }] } },
      ]),
    );
  },
  "a Sandbox some": async ({ e1, change, sandboxSituation, module }) => {
    const resource = e1().sandbox!.resource!;
    sandboxSituation.situations.set(resource, { kind: "ceased" });
    change.gone.add(resource);
    await module().resourceChanges.changed({ owner: { type: "work", unit: "u1" } });
  },
  "Condução ouve a mesma Parada, agora com as Tentativas esgotadas": async (world) => {
    const { steering, heard, e1 } = world;
    await inTime(world, () =>
      expect(steering.known("r1").stops).toMatchObject([
        { causes: [{ code: "attempts-exhausted", fact: { code: "sandbox-vanished" } }] },
      ]),
    );
    const opened = heard().flatMap((each) => (each.kind === "stopOpened" ? [each.stop] : []));
    expect(new Set(opened.map(({ stop, openedAt }) => `${stop} ${openedAt}`)).size).toBe(1);
    expect(steering.known("r1").stops).toEqual(e1().stops);
  },
  "o time dá mais uma Tentativa": async ({ module, steering }) => {
    const { stop } = steering.known("r1").stops[0]!;
    const answer = await module().stopActs.grantAttempt({ run: "r1", stop, act: "act-1" });
    expect(answer).toEqual({ kind: "done", remaining: [] });
  },
  "Condução ouve que essa Parada acabou, e outro agente começa": async (world) => {
    await inTime(world, () => expect(world.born).toHaveLength(2));
    expect(world.steering.known("r1").stops).toEqual([]);
    expect(world.steering.known("r1").released).toEqual(["a1"]);
  },
});
