import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { scenarios } from "@factory/shared/scenarios";
import { beforeAll, expect, type TestContext, vi } from "vitest";
import type { SandboxOperation } from "../../src/api/sandbox-operation.ts";
import type { Slots } from "../../src/api/slots.ts";
import { temporaryFolder } from "../folder.ts";
import { builtProgram, sandbox } from "../sandbox.ts";
import { expectNothingLeft, offered, runTheProgram } from "./operable.ts";
import { at, begun, obtaining, owner, r1, resourcesFor, s1 } from "./resources.ts";

beforeAll(async () => {
  await builtProgram();
}, 120_000);

const s2 = { id: "s2", owner: { type: "work", unit: "W2" } } as const;

async function begin(t: TestContext) {
  const [verifying, working] = await Promise.all([sandbox(), sandbox()]);
  const place = resourcesFor(t);
  // The first one constructs, and that asks for Docker: its program is in memory.
  runTheProgram(place.world, { "i-2": verifying, "i-3": working });
  const { execution, engineering } = place.neighbors.resourceChanges;
  return {
    ...place,
    module: await place.open(),
    folder: await temporaryFolder(t),
    verifying,
    working,
    /** The sandbox of W1. */
    resource: "",
    ran: undefined as Awaited<ReturnType<SandboxOperation["run"]>> | undefined,
    slotOfW2: undefined as Awaited<ReturnType<Slots["request"]>> | undefined,
    /** The owners that each of the two modules was told of since the last time. */
    told: () => [execution.received.splice(0), engineering.received.splice(0)],
  };
}

const once = [[owner], [owner]];
const linesOf = (...lines: string[]) => lines.map((line) => `${line}\n`).join("");

scenarios(import.meta.filename, begin, {
  "que a Instalação tem uma Vaga só, do Provedor main": ({ neighbors }) => {
    const { providers } = neighbors.sandboxProviders.values!;
    if (providers.length !== 1 || providers[0]!.capacity !== 1) throw new Error("another capacity");
  },

  "às {time} o Trabalho W1 recebe a Vaga e pede a Imagem do `Dockerfile` dele": async (
    world,
    time,
  ) => {
    const { until, module } = world;
    world.world.work.scriptSeconds = 180;
    await until(time);
    const { kind } = await module.slots.request(s1);
    if (kind !== "granted") throw new Error(kind);
    await module.images.obtain(obtaining);
  },
  "a construção termina, às {time}": async (world, time) => {
    await begun(world);
    await world.until(time);
  },
  "essa Sandbox acaba, e W1 pede uma da Imagem": async (world) => {
    const answer = await world.module.images.obtain(obtaining);
    if (answer.kind !== "ready") throw new Error(answer.kind);
    await world.clock.advance(10_000);
    const { state } = [...world.world.instances.values()].at(-1)!;
    if (state !== "deleted") throw new Error(state);
    world.told();
    world.resource = await offered(world, { ...r1, image: answer.image });
    await world.clock.advance(0);
  },
  "Execução manda para a Sandbox um arquivo com três linhas fora de ordem": async ({
    module,
    folder,
    resource,
  }) => {
    const from = join(folder, "from");
    await writeFile(from, linesOf("two", "three", "one"));
    const to = "/workspace/linhas.txt";
    const { kind } = await module.sandboxOperation.putFile({ resource, from, to, seconds: 60 });
    if (kind !== "put") throw new Error(kind);
  },
  "roda nela {code}": async (world, command) => {
    const { module, resource } = world;
    world.ran = await module.sandboxOperation.run({
      resource,
      id: "c1",
      invocation: null,
      argv: command.split(" "),
      cwd: "/workspace",
      seconds: 60,
      maxOutputBytes: 1000,
    });
  },
  "o Trabalho W2 pede uma Vaga": async (world) => {
    world.slotOfW2 = await world.module.slots.request(s2);
  },
  "às {time} Execução deixa a Sandbox": async ({ until, world, module, resource }, time) => {
    await until(time);
    // The ones that prepared the image have ended.
    world.ends.length = 0;
    await module.sandboxes.releaseUse({ resource });
  },
  "Engenharia diz que o progresso está guardado": async ({ clock, module, resource }) => {
    await module.sandboxPreservation.release({ resource });
    await clock.advance(0);
  },
  "W1 devolve a Vaga": async ({ clock, module }) => {
    await module.slots.end(s1);
    await clock.advance(0);
  },

  "a Factory confere a Imagem numa Sandbox à parte, e ela serve": async (world) => {
    const { clock, module, verifying } = world;
    await clock.advance(10_000);
    await vi.waitFor(async () => {
      await clock.advance(0);
      expect(await module.images.obtain(obtaining)).toMatchObject({ kind: "ready" });
    }, 5000);
    const requests = verifying.calls.map(({ input }) => JSON.stringify(input));
    expect(requests.filter((text) => text.includes('\\"op\\":\\"verify\\"'))).not.toEqual([]);
  },
  "ela nasce na conta do Provedor main, com a etiqueta que a identifica": (world) => {
    const { records, resource } = world;
    expect(world.world.received.at(-1)).toEqual({
      at: "2026-12-28T10:03:20.000Z",
      project: "prj_123",
      region: "us-east-1",
      size: "small",
      resource,
      mark: records.read.one("SELECT mark FROM installation")!["mark"],
      owner,
      auxiliary: false,
      from: { snapshot: `snap-of-${world.world.saved[0]!.object}` },
    });
  },
  "Execução e Engenharia são avisadas de que ela abriu": async ({ told, module, resource }) => {
    expect(told()).toEqual(once);
    expect(await module.sandboxSituation.read({ resource })).toEqual({ kind: "alive" });
  },
  "o comando termina sem erro": ({ ran }) => {
    expect(ran).toMatchObject({ kind: "finished", exitCode: 0 });
  },
  "o arquivo {code} chega da Sandbox com as três linhas em ordem": async (
    { module, folder, resource },
    name,
  ) => {
    const into = join(folder, "into");
    const file = { resource, path: `/workspace/${name}`, into, maxBytes: 1000, seconds: 60 };
    expect(await module.sandboxOperation.takeFile(file)).toMatchObject({ kind: "taken" });
    expect(await readFile(into, "utf8")).toBe(linesOf("one", "three", "two"));
  },
  "ele não a recebe, porque W1 ocupa a única que há": ({ slotOfW2 }) => {
    expect(slotOfW2).toMatchObject({ kind: "unavailable", reason: { code: "no-slot" } });
  },
  "às {time} a Factory ainda não mandou encerrá-la": async ({ until, world }, time) => {
    await until(time);
    expect(world.ends).toEqual([]);
  },
  "a Factory manda encerrar a Sandbox às {time}": ({ world }, time) => {
    expect(world.ends).toEqual([at(time)]);
  },
  "a Vaga ainda não voltou": async ({ module }) => {
    expect(await module.slots.read(s1)).toEqual({ kind: "ending" });
  },
  "às {time} o Provedor mostra que a Sandbox parou, e a Vaga volta": async (world, time) => {
    const { until, module, neighbors, resource } = world;
    await until(time);
    expect(world.world.readings.at(-1)).toBe(at(time));
    expect(await module.sandboxSituation.read({ resource })).toEqual({ kind: "ceased" });
    expect(await module.slots.read(s1)).toEqual({ kind: "ended" });
    expect(neighbors.slotChanges.told).toBe(1);
  },
  "Execução e Engenharia são avisadas de que ela acabou": ({ told }) => {
    expect(told()).toEqual(once);
  },
  "a conta do Provedor fica vazia, e nada fica rodando": async ({ world, verifying, working }) => {
    await expectNothingLeft(world, [verifying, working]);
  },
  "ele a recebe": ({ slotOfW2 }) => {
    expect(slotOfW2).toEqual({ kind: "granted" });
  },
  "nenhuma falha aparece no log": ({ logged }) => {
    expect(logged).toEqual([]);
  },
});
