import { inspect } from "node:util";
import { textOf } from "@factory/shared/clock";
import { controlledClock } from "@factory/shared/controlled-clock";
import { expect, onTestFinished, vi } from "vitest";
import type { ResourceChanges } from "../../src/api/resource-changes.ts";
import { transfersIn } from "../../src/adapters/transfers.ts";
import { createWithin } from "../../src/adapters/within.ts";
import { createPreservationDiscard } from "../../src/application/preservation-discard.ts";
import { endOfText } from "../../src/adapters/end-of-text.ts";
import { sha256 } from "../../src/adapters/construction-files.ts";
import { createReadObject } from "../../src/application/image-object.ts";
import { createCarried, createImageWork, createSettled } from "../../src/application/image-work.ts";
import { createImages } from "../../src/application/images.ts";
import { createResourceWork } from "../../src/application/resource-work.ts";
import { createSandboxOperation } from "../../src/application/sandbox-operation.ts";
import { createSandboxPreservation } from "../../src/application/sandbox-preservation.ts";
import { createReadings } from "../../src/application/readings.ts";
import { createResourceActs } from "../../src/application/resource-acts.ts";
import { createSandboxSituation } from "../../src/application/sandbox-situation.ts";
import { createSandboxes } from "../../src/application/sandboxes.ts";
import { createSlotEnd } from "../../src/application/slot-end.ts";
import { createSlots } from "../../src/application/slots.ts";
import type { Allocation } from "../../src/domain/execution-capacity.ts";
import type { Image } from "../../src/domain/image.ts";
import type { Informed } from "../../src/domain/informed.ts";
import { type Fact, factOf, type Resource } from "../../src/domain/resource.ts";
import {
  imagesInMemory,
  type KeptReceipts,
  receiptsInMemory,
  resourcesInMemory,
} from "../doubles/documents.ts";
import { executionCapacityInMemory } from "../doubles/execution-capacity.ts";
import { markedKey, providerWorld } from "../doubles/provider-world.ts";
import { endless } from "../doubles/writes.ts";
import { readyImage } from "../image.ts";
import { neighborsOf } from "../neighbors.ts";

export const owner = { type: "work", unit: "W1" } as const;
export const s1 = { id: "s1", owner };
export const r1 = { id: "r1", owner, slot: "s1", image: { image: "m1", preparation: 1 } };
export const c1 = {
  resource: "S1",
  id: "c1",
  invocation: null,
  argv: ["true"],
  cwd: "/workspace",
  seconds: 60,
  maxOutputBytes: 1000,
};
export const waits = (code: string) => ({ kind: "wait", reason: { code } });

/** W1 has the slot `s1`, and the preparation 1 of the image `m1` is ready. */
export function installation() {
  const allocations = new Map<string, Allocation>([
    [
      "s1",
      { id: "s1", owner, provider: "main", state: "granted", since: "2026-12-28T09:00:00.000Z" },
    ],
  ]);
  const images = new Map<string, Image>([["m1", readyImage()]]);
  const kept = new Map<string, Resource>();
  const receipts: KeptReceipts = new Map();
  const writes = endless();
  const neighbors = neighborsOf();
  const clock = controlledClock("2026-12-28T10:00:00.000Z");
  const world = providerWorld(clock);
  const keys = new Map([["lizard-key", markedKey]]);
  const silences: string[] = [];
  /** Each time that a request of an image woke the loop, and an act of the team. */
  const woken: string[] = [];
  const hurried: string[] = [];
  /** Why each step of an image was given up. */
  const stops: string[] = [];
  /** What each module finds in the records when a notice arrives there. */
  const heard: Record<Informed, (Fact | null)[]> = { execution: [], engineering: [] };
  const hears = (name: Informed): ResourceChanges => ({
    async changed(request) {
      const answer = await neighbors.resourceChanges[name].changed(request);
      heard[name].push(...[...kept.values()].map(factOf));
      return answer;
    },
  });
  let ids = 0;
  onTestFinished(() => {
    const written = [kept, images, world.received, world.saved, stops];
    expect(inspect(written, { depth: Infinity })).not.toContain(markedKey);
    // Every machine that still runs has its record, which is open, and holds its slot.
    for (const { resource, state } of world.instances.values()) {
      const { request, outcome } = kept.get(resource)!;
      const isHeld = outcome === null && allocations.get(request.slot)!.state !== "ended";
      expect({ resource, isHeld: isHeld || state !== "running" }).toEqual({
        resource,
        isHeld: true,
      });
    }
  });
  /** Again over the same records, as another process. */
  function create() {
    const deps = {
      ...neighbors,
      resourceChanges: { execution: hears("execution"), engineering: hears("engineering") },
      capacity: executionCapacityInMemory(allocations, writes),
      images: imagesInMemory(images, writes),
      resources: resourcesInMemory(kept, receipts, writes),
    };
    const now = () => textOf(clock.now());
    const wake = () => {};
    const slotEnd = createSlotEnd({ ...deps, now, reportLostHint: () => {} });
    const sandboxes = createSandboxes({
      ...deps,
      newId: () => `S${(ids += 1)}`,
      now,
      wake,
    });
    const reportSilence = (_resource: string, detail: string) => void silences.push(detail);
    const work = createResourceWork({
      ...deps,
      slotEnd,
      credentialFiles: {
        key: async (reference) => keys.get(reference) ?? null,
        async pathOf() {
          throw new Error("nothing here gives an access to an agent");
        },
      },
      providers: { lizard: world.provider },
      mark: () => "0123456789ab",
      now,
      within: createWithin(clock),
      reportSilence,
    });
    /** The loop of this process stops. */
    const stopping = new AbortController();
    const transfers = transfersIn("/nowhere");
    const shared = {
      ...deps,
      constructionFiles: {
        factoryPart: async () => ({ addition: "", contract: "contract", program: "program" }),
        contract: async () => ["tmp", "docker", "workspace", "shell", "bash", "git"],
        pack: async () => {},
      },
      declarations: new Map(),
      carried: createCarried(deps),
      settled: createSettled(deps),
      readObject: createReadObject(work.reachAccount),
    };
    const imageWork = createImageWork({
      ...shared,
      linkOf: work.linkOf,
      readInstance: work.readInstance,
      endOfText,
      reachAccount: work.reachAccount,
      // The clock does not wait for the disk.
      transfers: { ...transfers, using: (use) => use("/nowhere/context") },
      mark: () => "0123456789ab",
      newId: () => `S${(ids += 1)}`,
      now,
      reportStop: (_image, detail) => void stops.push(detail),
    });
    const ofImages = () =>
      imageWork
        .objects()
        .flatMap((object) => imageWork.plan(object).due.map((o) => ({ ...o, object })))
        .map((operation) => ({ ...operation, run: () => operation.run(stopping.signal) }));
    const all = () => [
      ...work.objects().flatMap((object) => work.plan(object).due.map((o) => ({ ...o, object }))),
      ...ofImages(),
    ];
    const isNotice = ({ name }: { readonly name: string }) => name.startsWith("tell-");
    const notices = () => all().filter(isNotice);
    const due = () => all().filter((operation) => !isNotice(operation));
    return {
      sandboxes,
      stopping,
      images: createImages({ ...shared, now, sha256, wake: (id) => void woken.push(id) }),
      declarations: shared.declarations,
      // No operation that passes through the disk is made with these doubles.
      operation: createSandboxOperation({
        ...deps,
        link: work.link,
        transfers,
        reportSilence,
      }),
      preservation: createSandboxPreservation({ ...deps, now, wake }),
      discards: createPreservationDiscard({ ...deps, now, wake }),
      situation: createSandboxSituation({ ...deps, look: work.look, wake }),
      recover: work.beginReadings,
      acts: createResourceActs({
        ...deps,
        receipts: receiptsInMemory(receipts, writes),
        now,
        wake: (id) => void hurried.push(id),
      }),
      ...createReadings({ ...deps, carried: shared.carried, now }),
      slots: createSlots({ ...deps, slotEnd, now, wake }),
      /** What the modules above were not told yet. */
      notices,
      /** Everything else. */
      due,
      /** Runs all that is due, once. */
      round: async () => {
        for (const notice of notices()) await notice.run();
        const answers = [];
        for (const operation of due()) answers.push(await operation.run());
        return answers;
      },
    };
  }
  return {
    silences,
    stops,
    woken,
    hurried,
    heard,
    allocations,
    prepared: images,
    kept,
    writes,
    neighbors,
    clock,
    world,
    keys,
    create,
  };
}

export type Place = ReturnType<typeof installation>;

/** `r1` was asked for, and nothing was sent yet. */
export async function requested() {
  const place = installation();
  const process = place.create();
  expect(await process.sandboxes.request(r1)).toMatchObject(waits("creating"));
  return { ...place, ...process };
}

export const endSlot = ({ allocations }: Place) => {
  allocations.set("s1", { ...allocations.get("s1")!, state: "ending" });
};
export const changeImage = ({ prepared }: Place) => {
  prepared.set("m1", readyImage(2));
};
export const stopInstallation = ({ neighbors }: Place) => {
  neighbors.operatingCondition.isStopping = true;
};

/** Calls `event` when the question arrives, before its answer. */
export function during<Port extends object>(port: Port, name: keyof Port, event: () => unknown) {
  const original = Reflect.get(port, name) as (...input: unknown[]) => unknown;
  const spy = vi.spyOn(port as Record<string, (...input: unknown[]) => unknown>, String(name));
  spy.mockImplementationOnce(async (...input) => {
    await event();
    return await original.apply(port, input);
  });
}
