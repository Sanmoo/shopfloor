import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { inspect } from "node:util";
import { controlledClock } from "@factory/shared/controlled-clock";
import type { Log } from "@factory/shared/log";
import { memoryDatabase } from "@factory/shared/sqlite";
import { expect, type TestContext, vi } from "vitest";
import { credentialFilesIn } from "../../src/adapters/credential-files.ts";
import { imagesIn, steps } from "../../src/adapters/records.ts";
import { createResources, type Lifecycle, type ResourcesModule } from "../../src/module.ts";
import { markedKey, providerWorld } from "../doubles/provider-world.ts";
import { readyImage } from "../image.ts";
import { neighborsOf } from "../neighbors.ts";

const tables = [
  "installation",
  "allocations",
  "images",
  "resources",
  "grants",
  "failures",
  "receipts",
];
/** What is inside every credential file of an agent. No record, answer or line may have it. */
export const markedCredential = "marked-credential-of-an-agent";

/** The real module, over a database in memory and an account of a provider. */
export function resourcesFor(t: TestContext) {
  const directory = mkdtempSync(join(tmpdir(), "resources-"));
  const credentials = mkdtempSync(join(tmpdir(), "credentials-"));
  const sandboxPrograms = mkdtempSync(join(tmpdir(), "resources-program-"));
  mkdirSync(join(sandboxPrograms, "linux-amd64"));
  writeFileSync(join(sandboxPrograms, "linux-amd64/factory-sandbox"), "the program");
  t.onTestFinished(() => {
    for (const folder of [directory, credentials, sandboxPrograms]) {
      rmSync(folder, { recursive: true });
    }
  });
  const memory = memoryDatabase(steps);
  /** What a test puts in the records, or looks for there. */
  const records = memory.open();
  const neighbors = neighborsOf();
  const clock = controlledClock("2026-12-28T10:00:00.000Z");
  const world = providerWorld(clock);
  /** The key files, by their names. */
  const keys = new Map([["lizard-key", markedKey]]);
  const logged: Parameters<Log>[0][] = [];
  const log: Log = (entry) => void logged.push(entry);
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
    for (const grant of records.read.all("SELECT * FROM grants")) {
      const { isOpen } = JSON.parse(String(grant["document"])) as { isOpen: boolean };
      expect(grant["is_open"]).toBe(Number(isOpen));
    }
    records.close();
    memory.discard();
    const written = inspect([kept, logged, answers, world.received], { depth: Infinity });
    for (const value of [markedKey, markedCredential]) expect(written).not.toContain(value);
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
    credentials,
    neighbors,
    clock,
    world,
    keys,
    logged,
    records,
    images: imagesIn(records, clock),
    /** Moves the clock to that time of the same day. */
    until: (time: string) => clock.advance(clock.now().until(at(time)).total("milliseconds")),
    /** The only sandbox there is. */
    resourceOfW1: () => String(records.read.one("SELECT id FROM resources")!["id"]),
    /** Again over the same records, as a new Controller. `cli`: as a command of the team, without one. */
    open: async (mode: "controller" | "cli" = "controller") => {
      await close();
      module = await createResources(
        {
          directory,
          credentials,
          sandboxPrograms,
          clock,
          log,
          ...neighbors,
        },
        {
          openDatabase: () => memory.open(),
          providers: { lizard: world.provider },
          credentialFiles: {
            ...credentialFilesIn(credentials, log),
            key: async (reference) => keys.get(reference) ?? null,
          },
        },
      );
      if (mode === "controller") {
        await module.recover();
        module.start();
      }
      const { accessGrants, sandboxes } = module;
      return Object.assign(module, {
        accessGrants: {
          ...accessGrants,
          async grant(request: Parameters<typeof accessGrants.grant>[0]) {
            const answer = await accessGrants.grant(request);
            answers.push(answer);
            return answer;
          },
        },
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

export const at = (time: string) => `2026-12-28T${time}.000Z`;
export const owner = { type: "work", unit: "W1" } as const;
export const s1 = { id: "s1", owner };
export const r1 = { id: "r1", owner, slot: "s1", image: { image: "m1", preparation: 1 } };

const files = [{ path: "Dockerfile", content: Buffer.from("FROM ubuntu"), executable: false }];
/** W1 asks for the image of its `Dockerfile`. */
export const obtaining = { owner, slot: "s1", files, supersedes: null };

/** W1 has the slot `s1`, and there is no image. */
export async function withSlot(t: TestContext) {
  const resources = resourcesFor(t);
  const module = await resources.open();
  await module.slots.request(s1);
  return { ...resources, module };
}

/** From now on, and until the end of the test, the only record of that table cannot be read. */
export function damage(
  t: TestContext,
  { records, logged }: ReturnType<typeof resourcesFor>,
  table: "resources" | "images" | "grants",
) {
  const { document } = records.read.one(`SELECT document FROM ${table}`)!;
  const write = (text: string) =>
    void records.transaction((db) => db.run(`UPDATE ${table} SET document = ?`, text));
  t.onTestFinished(() => {
    write(String(document));
    logged.length = 0;
  });
  write("{");
}

/** The files of the construction pass through the disk, and the clock would not wait for it. */
export async function begun({ clock, world }: ReturnType<typeof resourcesFor>) {
  await vi.waitFor(async () => {
    await clock.advance(0);
    const constructing = [...world.instances.values()].filter(
      ({ isUploaded, state }) => isUploaded && state === "running",
    );
    if (constructing.some(({ program }) => program.scripts === 0)) throw new Error("not begun");
  });
}

/** `r1` was asked for at 10:00:00, and the loop did nothing yet. */
export async function requested(t: TestContext) {
  const place = resourcesFor(t);
  place.images.create("m1", {
    aggregate: readyImage(),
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
  return { ...place, resource: await offer(place) };
}

/** W1 asks for `r1` until it answers `ready`. The clock does not move. */
export async function offer({
  clock,
  module,
}: Pick<Awaited<ReturnType<typeof requested>>, "clock" | "module">) {
  await module.sandboxes.request(r1);
  await clock.advance(0);
  const answer = await module.sandboxes.request(r1);
  if (answer.kind !== "ready") throw new Error(`the sandbox is ${answer.kind}`);
  return answer.resource;
}
