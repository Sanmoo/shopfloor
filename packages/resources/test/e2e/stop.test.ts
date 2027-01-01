import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { scenarios } from "@factory/shared/scenarios";
import { expect, type TestContext } from "vitest";
import { reasonOf } from "../../src/domain/reason.ts";
import { readyImage } from "../image.ts";
import {
  begun,
  markedCredential,
  obtaining,
  offer,
  owner,
  r1,
  resourcesFor,
  s1,
} from "./resources.ts";

async function begin(t: TestContext) {
  const place = resourcesFor(t);
  place.images.create("m1", { aggregate: readyImage(), answer: { kind: "ready" } });
  const module = await place.open();
  await module.slots.request(s1);
  return { ...place, module };
}
type World = Awaited<ReturnType<typeof begin>>;

const ofGrant = "o agente ainda pode usá-la";
const goesOn = "A Factory continua sozinha. Se demorar, veja `factory problem`.";
const verifying = (id: string): string =>
  expect.stringContaining(`Para ler agora, rode \`factory resource ${id} verify\`.`);
/** What only the provider can say. */
const ofProvider = ["falta a prova de que ela parou", "ninguém sabe se ela foi criada"];
const causes = new Map([
  ["Execução ainda a usa", reasonOf("use-open").text],
  ["o progresso não está guardado", reasonOf("preservation-open").text],
  ["falta a prova de que ela parou", reasonOf("cessation-unconfirmed").text],
  ["ninguém sabe se ela foi criada", reasonOf("creation-uncertain").text],
  ["a construção ainda roda nela", reasonOf("constructing").text],
  [ofGrant, "Um processo de agente ainda pode usar credenciais."],
]);

/** The rows are who the stop waits for, and each reason. */
async function waitsFor({ module, resourceOfW1 }: World, rows: string[][]) {
  const items = [...Map.groupBy(rows, ([who]) => who).values()].map((all) => ({
    subject: all[0]![1] === ofGrant ? "Concessão g1" : `Recurso ${resourceOfW1()}`,
    cause: all.map(([, why]) => causes.get(why!)).join(" "),
    action: all.some(([, why]) => ofProvider.includes(why!)) ? verifying(resourceOfW1()) : goesOn,
  }));
  expect(await module.safeStop.check()).toEqual({ kind: "pending", items });
}
async function isConfirmed({ module }: World) {
  expect(await module.safeStop.check()).toEqual({ kind: "confirmed" });
}

scenarios(import.meta.filename, begin, {
  "que W1 usa uma Sandbox, e um agente dele tem acesso a uma credencial": async (world) => {
    await offer(world);
    writeFileSync(join(world.credentials, "docs-key"), markedCredential, { mode: 0o600 });
    const item = {
      name: "docs",
      purpose: "mcp",
      reference: "docs-key",
      destination: "docs",
    } as const;
    const request = { id: "g1", owner, items: [item], restrictions: [] };
    const { kind } = await world.module.accessGrants.grant(request);
    if (kind !== "granted") throw new Error(kind);
  },
  "que a Imagem de W1 está sendo construída": async (world) => {
    world.world.work.scriptSeconds = 1700;
    await world.module.images.obtain(obtaining);
    await begun(world);
  },
  "que W1 pediu uma Sandbox, o Provedor saiu do ar, e a resposta dele se perdeu": async ({
    module,
    clock,
    world,
  }) => {
    world.creation = "its answer is lost";
    await module.sandboxes.request(r1);
    await clock.advance(0);
    world.isDown = true;
  },

  "às {time} o time manda parar": async ({ until, neighbors, module }, time) => {
    await until(time);
    neighbors.operatingCondition.isStopping = true;
    await module.installationChanges.changed();
  },
  "o agente termina, e Execução deixa a Sandbox": async ({ module, resourceOfW1 }) => {
    await module.accessGrants.end({ id: "g1" });
    await module.sandboxes.releaseUse({ resource: resourceOfW1() });
  },
  "às {time} Engenharia acaba de guardar o progresso": async (world, time) => {
    await world.until(time);
    await world.module.sandboxPreservation.release({ resource: world.resourceOfW1() });
    await world.clock.advance(0);
  },
  "o Controlador parte de novo, e W1 pede a Imagem outra vez": async (world) => {
    world.neighbors.operatingCondition.isStopping = false;
    world.module = await world.open();
  },
  "o Provedor sai do ar": ({ world }) => {
    world.isDown = true;
  },
  "o Provedor volta": ({ world }) => {
    world.isDown = false;
  },
  "o time roda a linha que a parada mostra": async ({ module, clock }) => {
    const answer = await module.safeStop.check();
    const [item] = answer.kind === "pending" ? answer.items : [];
    const [, resource] = /`factory resource (\S+) verify`/.exec(item!.action)!;
    const command = { id: "1-c1", author: "ana" };
    await module.resourceActs.verifyAgain({ command, resource: resource! });
    await clock.advance(0);
  },

  "a parada espera por:": waitsFor,
  "às {time} a parada ainda espera por:": async (world, time, rows) => {
    await world.until(time);
    await waitsFor(world, rows);
  },
  "às {time}, com a prova de que a máquina parou, a parada é confirmada": async (world, time) => {
    await world.clock.advance(9_999);
    expect((await world.module.safeStop.check()).kind).toBe("pending");
    await world.until(time);
    await isConfirmed(world);
  },
  "em até {int} segundos a construção é largada, e a parada é confirmada": async (
    world,
    seconds,
  ) => {
    await world.clock.advance(seconds * 1000);
    await isConfirmed(world);
  },
  "em até {int} minutos a Factory acha a Sandbox, a encerra, e a parada é confirmada": async (
    world,
    minutes,
  ) => {
    await world.clock.advance(minutes * 60_000);
    expect(world.world.ends).toHaveLength(1);
    await isConfirmed(world);
  },
  "a parada é confirmada": isConfirmed,
  "nenhuma máquina roda na conta do Provedor": ({ world }) => {
    expect([...world.instances.values()].map(({ state }) => state)).toEqual(["deleted"]);
  },
  "a construção recomeça, e o `Dockerfile` não leva a culpa": async ({ module }) => {
    expect(await module.images.obtain(obtaining)).toMatchObject({
      kind: "wait",
      reason: { code: "constructing" },
    });
  },
});
