import { scenarios } from "@factory/shared/scenarios";
import { expect, type TestContext } from "vitest";
import type { Images } from "../../src/api/images.ts";
import type { Owner } from "../../src/api/types.ts";
import { at, begun, obtaining, owner, r1, resourcesFor, s1 } from "./resources.ts";

const files = [
  { path: "setup/a.sh", content: Buffer.from("true"), executable: true },
  { path: "Dockerfile", content: Buffer.from("FROM ubuntu"), executable: false },
];

async function begin(t: TestContext) {
  const place = resourcesFor(t);
  const { neighbors, clock, world } = place;
  const module = await place.open();
  /** What the last one that asked for the image has, and what it heard. */
  let asking: Parameters<Images["obtain"]>[0] = { ...obtaining, files };
  const self = {
    ...place,
    module,
    answer: undefined as Awaited<ReturnType<Images["obtain"]>> | undefined,
    /** What it heard before that. */
    before: undefined as Awaited<ReturnType<Images["obtain"]>> | undefined,
    constructions: () => world.received.filter(({ from }) => from === "construction").length,
    told: () => {
      const { execution, engineering } = neighbors.resourceChanges;
      return [execution.received.splice(0), engineering.received.splice(0)];
    },
    async ask(change: Partial<typeof asking> = {}) {
      asking = { ...asking, ...change };
      self.before = self.answer;
      self.answer = await module.images.obtain(asking);
    },
    /** W1 is over, and another work has the only slot. */
    async pass(unit: string, slot: string): Promise<{ owner: Owner; slot: string }> {
      await module.slots.end(s1);
      await clock.advance(60_000);
      const next = { type: "work", unit } as const;
      const { kind } = await module.slots.request({ id: slot, owner: next });
      if (kind !== "granted") throw new Error(kind);
      return { owner: next, slot };
    },
  };
  return self;
}

scenarios(import.meta.filename, begin, {
  "que construir a Imagem leva {int} segundos, e conferi-la, {int}": (
    { world },
    scriptSeconds,
    verificationSeconds,
  ) => {
    Object.assign(world.work, { scriptSeconds, verificationSeconds });
  },
  "que a linha 4 do `Dockerfile` falha": ({ world }) => {
    const errors = "Dockerfile:4: npm: not found";
    Object.assign(world.work, { scriptSeconds: 180, exitCode: 1, errors });
  },
  "que W1 tem uma Vaga": async ({ module }) => {
    const { kind } = await module.slots.request(s1);
    if (kind !== "granted") throw new Error(kind);
  },

  "às {time} W1 pede a Imagem do `Dockerfile` dele": async (world, time) => {
    await world.until(time);
    await world.ask();
    await begun(world);
  },
  "W1 acaba, e uma hora depois W2, de outro repositório, pede a Imagem dos mesmos arquivos": async (
    world,
  ) => {
    const next = await world.pass("W2", "s2");
    await world.clock.advance(3600_000);
    await world.ask({ ...next, files: files.toReversed() });
  },
  "W1 acaba, e W2 pede a Imagem dos mesmos arquivos": async (world) => {
    await world.ask(await world.pass("W2", "s2"));
  },
  "a causa deixa de existir, e o time manda W2 tentar de novo": async (world) => {
    const { answer } = world;
    if (answer?.kind !== "refused") throw new Error(answer?.kind);
    world.world.work.exitCode = 0;
    await world.ask({ supersedes: answer.image });
    await begun(world);
  },
  "às {time} o time cancela W1, e ele devolve a Vaga": async ({ until, module }, time) => {
    await until(time);
    await module.slots.end(s1);
  },

  "ela começa a ser construída, com os arquivos do time e o programa da Factory": (world) => {
    expect(world.answer).toMatchObject({ kind: "wait", reason: { code: "constructing" } });
    const [construction] = [...world.world.instances.values()];
    const context = String(construction!.program.folders.get("/build/context"));
    for (const inside of ["FROM ubuntu", "setup/a.sh", "the program"]) {
      expect(context).toContain(inside);
    }
  },
  "às {time}, com a primeira Sandbox encerrada, outra começa a conferi-la": async (world, time) => {
    const { records } = world;
    await world.until(time);
    await world.ask();
    expect(world.answer).toMatchObject({ kind: "wait", reason: { code: "verifying" } });
    const mark = records.read.one("SELECT mark FROM installation")!["mark"];
    const object = expect.stringMatching(`^factory-${String(mark)}-[0-9a-f-]{36}$`) as string;
    expect(world.world.saved).toEqual([{ at: at("10:02:50"), object }]);
    const from = { snapshot: `snap-of-${world.world.saved[0]!.object}` };
    expect(world.world.received).toMatchObject([
      { at: at("10:00:00"), auxiliary: true, from: "construction", owner },
      { at: at(time), auxiliary: true, from, owner },
    ]);
    expect([...world.world.instances.values()].map(({ state }) => state)).toEqual([
      "deleted",
      "running",
    ]);
  },
  "às {time} ela ainda não está pronta": async (world, time) => {
    await world.until(time);
    await world.ask();
    expect(world.answer).toMatchObject({ kind: "wait", reason: { code: "verifying" } });
    world.told();
  },
  "às {time} ela está pronta, e Execução e Engenharia são avisadas": async (world, time) => {
    await world.until(time);
    expect(world.told()).toEqual([[owner], [owner]]);
    await world.ask();
    expect(world.answer).toMatchObject({ kind: "ready", image: { preparation: 1 } });
  },
  "ele a recebe na hora, sem construir de novo": ({ answer, before, constructions }) => {
    expect(before?.kind).toBe("ready");
    expect(answer).toEqual(before);
    expect(constructions()).toBe(1);
  },
  "a Sandbox de W2 nasce dela": async ({ module, clock, world, answer }) => {
    if (answer?.kind !== "ready") throw new Error(answer?.kind);
    const w2 = { type: "work", unit: "W2" } as const;
    const request = { ...r1, id: "r2", owner: w2, slot: "s2", image: answer.image };
    await module.sandboxes.request(request);
    await clock.advance(0);
    expect(await module.sandboxes.request(request)).toMatchObject({ kind: "ready" });
    const from = { snapshot: `snap-of-${world.saved[0]!.object}` };
    expect(world.received.at(-1)).toMatchObject({ auxiliary: false, owner: w2, from });
  },
  "ela é recusada, com o fim do que a construção escreveu: {code}": async (world, output) => {
    await world.clock.advance(180_000);
    await world.ask();
    expect(world.answer).toMatchObject({
      kind: "refused",
      image: { preparation: 1 },
      refusal: { type: "construction-failed", output, minutes: null },
    });
  },
  "ele recebe a mesma recusa, sem construir de novo": ({ answer, before, constructions }) => {
    expect(before?.kind).toBe("refused");
    expect(answer).toEqual(before);
    expect(constructions()).toBe(1);
  },
  "a Imagem é construída outra vez, e fica pronta": async (world) => {
    expect(world.answer).toMatchObject({ kind: "wait", reason: { code: "constructing" } });
    await world.clock.advance(200_000);
    await world.ask();
    expect(world.answer).toMatchObject({ kind: "ready", image: { preparation: 2 } });
    expect(world.constructions()).toBe(2);
  },
  "a Vaga ainda não voltou, porque a construção ainda roda": async ({ module, world }) => {
    expect(await module.slots.read(s1)).toEqual({ kind: "ending" });
    expect(world.instances.get("i-1")!.state).toBe("running");
  },
  "em até {int} segundos a construção para, e a Vaga volta": async (world, seconds) => {
    await world.clock.advance(seconds * 1000);
    expect(await world.module.slots.read(s1)).toEqual({ kind: "ended" });
    expect(world.world.saved).toEqual([]);
    const detail = "nobody waits for it any more";
    const image = expect.any(String) as string;
    expect(world.logged).toEqual([{ code: "image-step-stopped", image, detail }]);
  },
  "nenhuma falha aparece no log": ({ logged }) => {
    expect(logged).toEqual([]);
  },
  "nenhuma máquina fica na conta do Provedor": async ({ clock, world }) => {
    // And none is created later.
    await clock.advance(3600_000);
    const states = [...world.instances.values()].map(({ state }) => state);
    expect(new Set(states)).toEqual(new Set(["deleted"]));
  },
});
