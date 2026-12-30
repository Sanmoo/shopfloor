import { scenarios } from "@factory/shared/scenarios";
import { expect, type TestContext } from "vitest";
import { markedKey } from "../doubles/provider-world.ts";
import { readyImage } from "../image.ts";
import { owner, r1, resourcesFor, s1 } from "./resources.ts";

const at = (time: string) => `2026-12-28T${time}.000Z`;

async function begin(t: TestContext) {
  const place = resourcesFor(t);
  const { clock, images } = place;
  images.create("m1", { aggregate: readyImage(), answer: { kind: "ready" } });
  const module = await place.open();
  await module.slots.request(s1);
  return {
    ...place,
    module,
    /** The sandbox of W1. */
    resource: "",
    until: (time: string) => clock.advance(clock.now().until(at(time)).total("milliseconds")),
    issues: async () => (await module.resourceAttention.list()).issues,
  };
}
type World = Awaited<ReturnType<typeof begin>>;

/** The rows are «O que houve» and «O que fazer». */
async function shows({ issues, resource }: World, since: string, rows: string[][]) {
  const [[, message], [, action]] = rows as [string[], string[]];
  // Its identity is another one each time.
  const named = action!.replace("S1", resource);
  expect(await issues()).toMatchObject([{ message, action: named, since: at(since) }]);
}

scenarios(import.meta.filename, begin, {
  "que o Provedor main está sem crédito": ({ world }) => {
    world.creation = "limit";
  },
  "que W1 usa a Sandbox S1": async (world) => {
    const { module, clock } = world;
    await module.sandboxes.request(r1);
    await clock.advance(0);
    const answer = await module.sandboxes.request(r1);
    if (answer.kind !== "ready") throw new Error(answer.kind);
    world.resource = answer.resource;
  },
  "que o arquivo da chave do Provedor main sumiu": ({ keys }) => keys.clear(),
  "que o Provedor main se nega a encerrar Sandboxes": ({ world }) => {
    world.end = "refused";
  },

  "às {time} o Trabalho W1 pede uma Sandbox": async ({ until, clock, module }, time) => {
    await until(time);
    await module.sandboxes.request(r1);
    await clock.advance(0);
  },
  "se passam {int} horas": ({ clock }, hours) => clock.advance(hours * 3600_000),
  "o time paga": ({ world }) => {
    world.creation = "works";
  },
  "às {time} ninguém mais precisa da Sandbox": async ({ until, clock, module, resource }, time) => {
    await until(time);
    await module.sandboxes.releaseUse({ resource });
    await module.sandboxPreservation.release({ resource });
    await clock.advance(0);
  },
  "às {time} o time corrige o arquivo": async ({ until, keys }, time) => {
    await until(time);
    keys.set("lizard-key", markedKey);
  },
  "o time encerra a Sandbox no painel": ({ world }) => {
    world.instances.get("i-1")!.state = "deleted";
  },
  "o time pede nova verificação": async ({ module, issues, clock }) => {
    const [issue] = await issues();
    // What `factory problem` puts in the line that it shows.
    const resource = issue!.target!.id;
    const command = { id: "1-c1", author: "ana" };
    const answer = await module.resourceActs.verifyAgain({ command, resource });
    if (answer.kind !== "accepted") throw new Error(answer.kind);
    await clock.advance(0);
  },

  "a Factory mostra um problema só, desde as {time}:": shows,
  "às {time} a Factory mostra um problema só, desde as {time}:": async (
    world,
    time,
    since,
    rows,
  ) => {
    await world.until(time);
    await shows(world, since, rows);
  },
  "às {time} ela pede ajuda com a chave, e não com a Sandbox, desde as {time}:": async (
    world,
    time,
    since,
    rows,
  ) => {
    await world.until(time);
    await shows(world, since, rows);
  },
  "a Factory ainda mostra o mesmo problema, até ler o Provedor de novo": async (world) => {
    await world.clock.advance(60_000);
    expect(await world.issues()).toMatchObject([{ since: at("22:00:00") }]);
  },
  "até às {time} a Factory não mostra problema nenhum": async ({ until, issues }, time) => {
    await until(time);
    expect(await issues()).toEqual([]);
  },
  "a Factory não mostra problema nenhum": async ({ issues }) => {
    expect(await issues()).toEqual([]);
  },
  "W1 ainda espera, com a Vaga": async ({ module }) => {
    expect(await module.sandboxes.request(r1)).toMatchObject({ kind: "wait" });
    expect(await module.slotOccupation.read()).toMatchObject({
      total: { limit: 1, taken: 1 },
      slots: [{ owner, waiting: [{ code: "provider-limit" }] }],
    });
  },
  "em até {int} segundos a Sandbox de W1 nasce": async ({ clock, module }, seconds) => {
    await clock.advance(seconds * 1000);
    expect(await module.sandboxes.request(r1)).toMatchObject({ kind: "ready" });
  },
  "em até {int} segundos a Factory manda encerrar a Sandbox": async ({ clock, world }, seconds) => {
    expect(world.ends).toEqual([]);
    await clock.advance(seconds * 1000);
    expect(world.ends).toHaveLength(1);
  },
  "{int} segundos depois a Sandbox de W1 está encerrada": async ({ clock, module }, seconds) => {
    await clock.advance(seconds * 1000);
    const { resources } = await module.ownerResources.read({ owner });
    expect(resources).toMatchObject([{ state: "absent" }]);
  },
  "a Sandbox de W1 está encerrada": async ({ module }) => {
    const { resources } = await module.ownerResources.read({ owner });
    expect(resources).toMatchObject([{ state: "absent" }]);
  },
  "ela só pediu ao Provedor que a encerrasse nestes horários:": async ({ clock, world }, rows) => {
    await clock.advance(2 * 3600_000);
    expect(world.ends).toEqual(rows.map(([time]) => at(time!)));
  },
});
