import { sampleDefinition } from "@factory/definition/api-test/definition-content";
import { scenarios } from "@factory/shared/scenarios";
import { expect, type TestContext, vi } from "vitest";
import type { AgentOrder, TurnMessage } from "../../src/application/agent-port.ts";
import { flush } from "../application/ceasing.ts";
import { type AgentMachine, agentMachine, diskFiles } from "../doubles/agent-machine.ts";
import type { Move } from "../doubles/agent-script.ts";
import { profile } from "../invocation.ts";
import { requestOf } from "../request.ts";
import { executionFor } from "./execution.ts";

const other = { ...profile, model: "claude-sonnet-5-6" };
const without = (resetsAt: string | null): Move => ({
  fail: "quota",
  text: "Claude quota exceeded",
  ...(resetsAt === null ? {} : { resetsAt }),
});
const night = "2026-12-31T04:00:00.000Z";

async function begin(t: TestContext) {
  const machines: AgentMachine[] = [];
  const born: { readonly order: AgentOrder; readonly message: TurnMessage }[] = [];
  /** What the agent of each turn does, in order. The ones after them work until they are stopped. */
  const scripts: Promise<readonly Move[]>[] = [];
  const place = await executionFor(t, ({ directory }) => {
    machines[0] ??= agentMachine(
      ({ order, message }) => {
        const script = scripts[born.push({ order, message }) - 1];
        const moves: Move[] = [];
        const wait = async () => void moves.push(...((await script) ?? [{ hang: true }]));
        moves.push({ act: wait });
        return moves;
      },
      { files: diskFiles, directory },
    );
    return machines[0].agents();
  });
  place.giveSlots();
  place.definitionContent.keep(sampleDefinition());
  place.definitionContent.apply(sampleDefinition().version);
  const first = Promise.withResolvers<readonly Move[]>();
  scripts.push(first.promise);
  const { clock } = place;
  return {
    ...place,
    born,
    scripts,
    first,
    alive: () => [...machines[0]!.processes.values()].filter(({ isAlive }) => isAlive),
    occurrence: (run: string) => place.runs.find(run)!.occurrences[0]!,
    /** Until the next time that it is this hour. Nothing works in the meantime, and whoever only waits looks every minute. */
    pass: async (hour: string) => {
      const now = clock.now().toZonedDateTimeISO("UTC");
      const today = now.withPlainTime(hour);
      const next = Temporal.ZonedDateTime.compare(today, now) > 0 ? today : today.add({ days: 1 });
      await clock.advance(next.epochMilliseconds - now.epochMilliseconds);
      await flush();
    },
  };
}
type World = Awaited<ReturnType<typeof begin>>;

/** Without the clock. The agents write to real folders. */
const soon = (isSo: () => void) => vi.waitFor(isSo, { timeout: 8000, interval: 5 });
/** The agent that stopped takes a while to be proved gone. */
const inSeconds = ({ clock }: World, isSo: () => void) =>
  soon(async () => {
    await clock.advance(250);
    isSo();
  });
const waits = (world: World, run = "r1") =>
  inSeconds(world, () => expect(world.occurrence(run).waiting).toMatchObject({ kind: "quota" }));
const goesOn = async (world: World, agents: number) => {
  await inSeconds(world, () => expect(world.born).toHaveLength(agents));
  expect(world.runs.find("r1")).toMatchObject({
    stops: [],
    occurrences: [{ attempt: 1, isAttemptOpen: true, waiting: null }],
  });
};

scenarios(import.meta.filename, begin, {
  "que são 23:00, e um agente trabalha na Execução do processo E1": async (world) => {
    await world.pass("23:00");
    world.module().start();
    const request = { ...requestOf("r1", "u1"), allocation: "a1" };
    await world.module().workRuns.implement(request);
    await soon(() => expect(world.born).toHaveLength(1));
  },
  "a cota do modelo dele acaba, e volta às 04:00": async (world) => {
    world.first.resolve([without(night)]);
    await waits(world);
  },
  "a Execução do processo E2 começa, com uma Vaga e o mesmo modelo": async (world) => {
    await world.module().workRuns.implement({ ...requestOf("r2", "u2"), allocation: "a2" });
    await waits(world, "r2");
  },
  "chega 04:00": ({ pass }) => pass("04:00"),
  "chega 04:02": ({ pass }) => pass("04:02"),
  "chega 05:02": ({ pass }) => pass("05:02"),
  "as duas esperam e devolveram a Vaga, e E2 nem pediu Sandbox": async (world) => {
    const { runs, born, steering } = world;
    expect(born).toHaveLength(1);
    for (const [run, allocation] of [
      ["r1", "a1"],
      ["r2", "a2"],
    ] as const) {
      expect(runs.find(run)).toMatchObject({
        stops: [],
        occurrences: [{ waiting: { kind: "quota" } }],
        allocation: null,
        sandbox: null,
        need: null,
      });
      await inSeconds(world, () => expect(steering.known(run).released).toEqual([allocation]));
    }
    expect(runs.find("r2")!.occurrences[0]!.declarations).toBe(0);
  },
  "as duas têm um agente, cada uma na Tentativa em que estava": async (world) => {
    await goesOn(world, 3);
    expect(world.occurrence("r2")).toMatchObject({ attempt: 1, waiting: null });
  },
  "o Controlador cai à 01:00 e volta às 05:00": async ({ pass, restart, clock }) => {
    await pass("01:00");
    const next = await restart();
    clock.set("2026-12-31T05:00:00.000Z");
    next.start();
  },
  "E1 tem outro agente na mesma hora, na mesma Tentativa": async ({ born, occurrence }) => {
    await soon(() => expect(born).toHaveLength(2));
    expect(occurrence("r1")).toMatchObject({ attempt: 1, waiting: null });
  },
  "nenhum outro começa depois dele": async ({ pass, born }) => {
    await pass("05:30");
    expect(born).toHaveLength(2);
  },
  "às 23:10 o time aplica uma Definição com outro modelo": async ({ pass, modelQueue }) => {
    await pass("23:10");
    modelQueue.queues = { builder: [other], "spec-reviewer": [other] };
  },
  "em até 1 minuto E1 tem outro agente, com o modelo novo": async (world) => {
    await world.pass("23:11");
    await goesOn(world, 2);
    expect(world.born[1]!.order.profile.profile).toEqual(other);
  },
  "às 04:01 o modelo ainda recusa, com uma hora que já passou": async (world) => {
    world.scripts.push(Promise.resolve([without(null)]));
    await world.pass("04:01");
    await inSeconds(world, () => expect(world.born).toHaveLength(2));
    await waits(world);
  },
  "E1 espera até as 05:01": async ({ records, pass, born }) => {
    // It was refused soon after 04:01, and the wait counts from then.
    const { failedAt, until } = records.quota(profile)!;
    expect(failedAt >= "2026-12-31T04:01").toBe(true);
    expect(Temporal.Instant.from(failedAt).until(until).total("minutes")).toBe(60);
    await pass("05:01");
    expect(born).toHaveLength(2);
  },
  "E1 tem outro agente, na mesma Tentativa": (world) => goesOn(world, 3),
  "o agente chama outro, cujo modelo não tem cota até as 04:00": async (world) => {
    world.first.resolve([
      { delegate: "spec-reviewer", prompt: "Review it.", turn: [without(night)] },
    ]);
    await waits(world);
  },
  "E1 espera pelo modelo do subagente, e nenhum agente está vivo": (world) => {
    expect(world.occurrence("r1").waiting).toMatchObject({ agent: "spec-reviewer" });
    expect(world.alive()).toEqual([]);
  },
  "o agente continua a conversa, e lê que a delegação foi interrompida": async (world) => {
    await goesOn(world, 2);
    expect(world.born[1]!.message).toMatchObject({
      context: { kind: "resumed", interrupted: [{ agent: "spec-reviewer" }] },
    });
  },
});
