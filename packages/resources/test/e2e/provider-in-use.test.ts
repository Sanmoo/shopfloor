import type { ConfigurationValidation } from "@factory/administration/api/configuration-validation";
import type { SandboxProvider } from "@factory/administration/api/sandbox-providers";
import { scenarios } from "@factory/shared/scenarios";
import { expect, type TestContext } from "vitest";
import { lizard } from "../neighbors.ts";
import { offered, s1 } from "./resources.ts";

const main = lizard("main", 1);
const b = lizard("b", 1);
const s2 = { id: "s2", owner: { type: "work", unit: "W2" } } as const;

type Answer = Awaited<ReturnType<ConfigurationValidation["validate"]>>;

async function begin(t: TestContext) {
  const place = await offered(t);
  const { module, neighbors } = place;
  let current: readonly SandboxProvider[] = [main];
  const configured = (sandboxProviders: readonly SandboxProvider[]) => ({
    references: ["lizard-key"],
    sandboxProviders,
  });
  /** What Administration does with a new `config.yaml`. */
  const apply = async (...providers: SandboxProvider[]) => {
    const request = { candidate: configured(providers), current: configured(current) };
    world.answer = await module.configurationValidation.validate(request);
    if (world.answer.kind !== "compatible") return;
    current = providers;
    neighbors.sandboxProviders.values = { providers };
    await module.installationChanges.changed();
  };
  const world = { ...place, apply, answer: undefined as Answer | undefined };
  return world;
}

scenarios(import.meta.filename, begin, {
  "que o Provedor main tem a única Vaga, e W1 usa uma Sandbox nela": async ({ module }) => {
    const { total, slots } = await module.slotOccupation.read();
    if (total.limit !== 1 || slots[0]?.provider !== "main") throw new Error("another occupation");
  },

  "o time tira main do `config.yaml` e põe outro no lugar, com o nome b": ({ apply }) => apply(b),
  "o time muda a região de main": ({ apply }) => apply({ ...main, region: "eu-west-1" }),
  "o time baixa a capacidade de main para 0 e acrescenta b, com capacidade 1": ({ apply }) =>
    apply({ ...main, capacity: 0 }, b),
  "W1 acaba, a Sandbox dele para, e a Vaga volta": async ({ module, clock, resource }) => {
    await module.sandboxes.releaseUse({ resource });
    await module.sandboxPreservation.release({ resource });
    await module.slots.end(s1);
    await clock.advance(10_000);
    const { kind } = await module.slots.read(s1);
    if (kind !== "ended") throw new Error(`the slot is ${kind}`);
  },
  "o time tira main do `config.yaml`": ({ apply }) => apply(b),

  "a Factory recusa a mudança, por causa da Sandbox e da Vaga de W1:": (
    { answer, resource },
    rows,
  ) => {
    const [[, message], [, fix]] = rows as [string[], string[]];
    const affected = [`Recurso ${resource}`, "Vaga s1"];
    expect(answer).toMatchObject({ kind: "incompatible", problems: [{ message, fix, affected }] });
  },
  "a Factory aceita a mudança": ({ answer }) => {
    expect(answer).toEqual({ kind: "compatible" });
  },
  "a Sandbox de W1 continua viva": async ({ module, resource, world }) => {
    expect(await module.sandboxSituation.read({ resource })).toEqual({ kind: "alive" });
    expect(world.ends).toEqual([]);
  },
  "W2 pede uma Vaga e não a recebe, porque W1 ainda ocupa a única que há": async ({
    module,
    neighbors,
  }) => {
    expect(await module.slots.request(s2)).toMatchObject({ reason: { code: "no-slot" } });
    expect(neighbors.slotChanges.told).toBe(0);
  },
  "Condução é avisada de que há Vaga, e W2 pede de novo e recebe uma em b": async ({
    module,
    neighbors,
  }) => {
    expect(neighbors.slotChanges.told).toBe(1);
    expect(await module.slots.request(s2)).toEqual({ kind: "granted" });
    const { slots } = await module.slotOccupation.read();
    expect(slots).toMatchObject([{ owner: s2.owner, provider: "b" }]);
  },
});
