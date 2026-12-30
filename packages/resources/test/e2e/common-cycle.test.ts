import { scenarios } from "@factory/shared/scenarios";
import { assert, expect, type TestContext } from "vitest";
import { owner, r1, requested, s1 } from "./resources.ts";

const at = (time: string) => `2026-12-28T${time}.000Z`;
const w2 = { type: "work", unit: "W2" } as const;
const s2 = { id: "s2", owner: w2 };

async function begin(t: TestContext) {
  const place = await requested(t);
  const { clock, neighbors } = place;
  return {
    ...place,
    /** The sandbox of W1. */
    resource: "",
    until: (time: string) => clock.advance(clock.now().until(at(time)).total("milliseconds")),
    /** The owners that each of the two modules was told of. */
    told: () => {
      const { execution, engineering } = neighbors.resourceChanges;
      return [execution.received, engineering.received];
    },
  };
}

scenarios(import.meta.filename, begin, {
  "que o Trabalho W1 recebeu às {time} a única Vaga do Provedor, e pediu uma Sandbox nela": async (
    { clock, module },
    time,
  ) => {
    assert(clock.now().equals(at(time)));
    expect((await module.slots.request(s2)).kind).toBe("unavailable");
  },

  "a Sandbox de W1 fica pronta": async (world) => {
    await world.clock.advance(0);
    const answer = await world.module.sandboxes.request(r1);
    assert(answer.kind === "ready");
    world.resource = answer.resource;
    await world.clock.advance(0);
  },
  "às {time} Execução retira a Proteção de uso": async ({ until, module, resource }, time) => {
    await until(time);
    await module.sandboxes.releaseUse({ resource });
  },
  "Engenharia retira a Proteção de preservação": async ({ clock, module, resource }) => {
    await module.sandboxPreservation.release({ resource });
    await clock.advance(0);
  },
  "W1 devolve a Vaga": async ({ clock, module }) => {
    expect(await module.slots.end(s1)).toEqual({ kind: "ending" });
    await clock.advance(0);
  },
  "o Trabalho W2 pede uma Vaga": async (world) => {
    expect(await world.module.slots.request(s2)).toEqual({ kind: "granted" });
  },

  "Execução e Engenharia são avisadas de que ela abriu": ({ told }) => {
    expect(told()).toEqual([[owner], [owner]]);
  },
  "a Sandbox de W1 está viva": async ({ module, resource }) => {
    expect(await module.sandboxSituation.read({ resource })).toEqual({ kind: "alive" });
  },
  "às {time} a Factory ainda não mandou encerrar a Sandbox": async ({ until, world }, time) => {
    await until(time);
    expect(world.ends).toEqual([]);
  },
  "a Factory manda encerrar a Sandbox às {time}": ({ world }, time) => {
    expect(world.ends).toEqual([at(time)]);
  },
  "a Vaga ainda não voltou": async ({ module }) => {
    expect(await module.slots.read(s1)).toEqual({ kind: "ending" });
  },
  "às {time} o Provedor mostra que a Sandbox parou, e a Vaga volta": async (
    { until, world, module, neighbors, resource },
    time,
  ) => {
    await until(time);
    expect(world.readings).toEqual([at(time)]);
    expect(await module.sandboxSituation.read({ resource })).toEqual({ kind: "ceased" });
    expect(await module.slots.read(s1)).toEqual({ kind: "ended" });
    expect(neighbors.slotChanges.told).toBe(1);
  },
  "Execução e Engenharia são avisadas de que ela acabou": ({ told }) => {
    // Once when it opened, and once now.
    expect(told()).toEqual([
      [owner, owner],
      [owner, owner],
    ]);
  },
  "a conta do Provedor está vazia": ({ world }) => {
    expect([...world.instances.values()].map(({ state }) => state)).toEqual(["deleted"]);
  },
  "W2 recebe a Vaga, e a Sandbox dele começa a ser criada": async ({ module }) => {
    expect(await module.slots.read(s2)).toEqual({ kind: "granted" });
    const r2 = { ...r1, id: "r2", owner: w2, slot: "s2" };
    expect(await module.sandboxes.request(r2)).toMatchObject({ reason: { code: "creating" } });
  },
  "nenhuma falha aparece no log": ({ logged }) => {
    expect(logged).toEqual([]);
  },
});
