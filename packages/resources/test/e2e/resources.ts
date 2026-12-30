import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { inspect } from "node:util";
import { controlledClock } from "@factory/shared/controlled-clock";
import type { Log } from "@factory/shared/log";
import { memoryDatabase } from "@factory/shared/sqlite";
import { expect, type TestContext } from "vitest";
import { imagesIn, steps } from "../../src/adapters/records.ts";
import { createResources, type Lifecycle, type ResourcesModule } from "../../src/module.ts";
import { markedKey, providerWorld } from "../doubles/provider-world.ts";
import { neighborsOf } from "../neighbors.ts";

const tables = ["installation", "allocations", "images", "resources", "failures"];

/** The real module, over a database in memory and an account of a provider. */
export function resourcesFor(t: TestContext) {
  const directory = mkdtempSync(join(tmpdir(), "resources-"));
  t.onTestFinished(() => rmSync(directory, { recursive: true }));
  const memory = memoryDatabase(steps);
  /** What a test puts in the records, or looks for there. */
  const records = memory.open();
  const neighbors = neighborsOf();
  const clock = controlledClock("2026-12-28T10:00:00.000Z");
  const world = providerWorld(clock);
  /** The key files, by their names. */
  const keys = new Map([["lizard-key", markedKey]]);
  const logged: Parameters<Log>[0][] = [];
  const answers: unknown[] = [];
  let module: (ResourcesModule & Lifecycle) | undefined;
  async function close() {
    await module?.stop();
    module?.close();
  }
  t.onTestFinished(async () => {
    await close();
    const kept = tables.map((table) => records.read.all(`SELECT * FROM ${table}`));
    const states = new Map(
      records.read
        .all("SELECT r.id, a.state FROM resources r JOIN allocations a ON a.id = r.slot")
        .map(({ id, state }) => [String(id), String(state)]),
    );
    records.close();
    memory.discard();
    const written = inspect([kept, logged, answers, world.received], { depth: Infinity });
    expect(written).not.toContain(markedKey);
    expect(logged.filter(({ code }) => code === "operation-failed")).toEqual([]);
    // What passes from a sandbox to this machine, or back, leaves nothing here.
    expect(readdirSync(directory)).toEqual(["transfers"]);
    expect(readdirSync(join(directory, "transfers"))).toEqual([]);
    // No slot is free with a machine that still runs under it.
    const under = [...world.instances.values()].filter(({ state }) => state === "running");
    for (const { resource } of under) expect(states.get(resource)).toMatch(/^(granted|ending)$/);
  });
  return {
    directory,
    neighbors,
    clock,
    world,
    keys,
    logged,
    records,
    images: imagesIn(records, clock),
    /** Again over the same records, as a new Controller. */
    open: async () => {
      await close();
      module = await createResources(
        {
          directory,
          credentials: "/nowhere",
          sandboxPrograms: "/nowhere",
          clock,
          log: (entry) => void logged.push(entry),
          ...neighbors,
        },
        {
          openDatabase: () => memory.open(),
          providers: { lizard: world.provider },
          credentialFiles: { key: async (reference) => keys.get(reference) ?? null },
        },
      );
      await module.recover();
      module.start();
      const { sandboxes } = module;
      return Object.assign(module, {
        sandboxes: {
          ...sandboxes,
          async request(request: Parameters<typeof sandboxes.request>[0]) {
            const answer = await sandboxes.request(request);
            answers.push(answer);
            return answer;
          },
        },
      });
    },
  };
}

export const owner = { type: "work", unit: "W1" } as const;
export const s1 = { id: "s1", owner };
export const r1 = { id: "r1", owner, slot: "s1", image: { image: "m1", preparation: 1 } };

/** `r1` was asked for at 10:00:00, and the loop did nothing yet. */
export async function requested(t: TestContext) {
  const place = resourcesFor(t);
  place.images.create("m1", {
    aggregate: { provider: "main", preparation: { number: 1, snapshot: "snap-1" } },
    answer: { kind: "ready" },
  });
  const module = await place.open();
  await module.slots.request(s1);
  await module.sandboxes.request(r1);
  return { ...place, module };
}

/** `r1` answered `ready`, at 10:00:00. */
export async function offered(t: TestContext) {
  const place = await requested(t);
  await place.clock.advance(0);
  const answer = await place.module.sandboxes.request(r1);
  if (answer.kind !== "ready") throw new Error(`the sandbox is ${answer.kind}`);
  return { ...place, resource: answer.resource };
}
