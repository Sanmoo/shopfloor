import { AsyncLocalStorage } from "node:async_hooks";
import type { SandboxProvider } from "@factory/administration/api/sandbox-providers";
import { describe, expect, test } from "vitest";
import type { Slots } from "../../src/api/slots.ts";
import type { Owner } from "../../src/api/types.ts";
import { createSlotEnd } from "../../src/application/slot-end.ts";
import { createSlots } from "../../src/application/slots.ts";
import type { Allocation } from "../../src/domain/execution-capacity.ts";
import { resourcesInMemory } from "../doubles/documents.ts";
import { executionCapacityInMemory } from "../doubles/execution-capacity.ts";
import { endless } from "../doubles/writes.ts";
import { lizard, neighborsOf } from "../neighbors.ts";

const ownerOf = (unit: string): Owner => ({ type: "work", unit });
const s1 = { id: "s1", owner: ownerOf("W1") };
const s2 = { id: "s2", owner: ownerOf("W2") };

type Watch = <Port extends object>(port: Port, name: string) => Port;

/** One slot, in the provider `main`. */
function installation() {
  const kept = new Map<string, Allocation>();
  const writes = endless();
  const neighbors = neighborsOf();
  return {
    kept,
    writes,
    neighbors,
    /** Again over the same records, as another process. */
    create: (watch: Watch = (port) => port) => {
      const capacity = watch(executionCapacityInMemory(kept, writes), "capacity");
      const now = () => "2026-12-28T10:00:00.000Z";
      const slotEnd = createSlotEnd({
        capacity,
        resources: resourcesInMemory(new Map(), new Map(), writes),
        slotChanges: neighbors.slotChanges,
        now,
        reportLostHint: () => {},
      });
      return createSlots({
        capacity,
        configurationHold: watch(neighbors.configurationHold, "configurationHold"),
        operatingCondition: watch(neighbors.operatingCondition, "operatingCondition"),
        sandboxProviders: watch(neighbors.sandboxProviders, "sandboxProviders"),
        slotEnd,
        now,
        wake: () => {},
      });
    },
  };
}

type Installation = ReturnType<typeof installation>;

const inForce = ({ kept }: Installation) =>
  [...kept.values()].filter(({ state }) => state === "granted").map(({ id }) => id);

test("the last slot, with an answer that was lost", async () => {
  const place = installation();
  const slots = place.create();
  await slots.request(s1);
  expect(await slots.request(s2)).toMatchObject({ kind: "unavailable" });

  const restarted = place.create();
  expect(await restarted.request(s1)).toEqual({ kind: "granted" });
  expect(inForce(place)).toEqual(["s1"]);
  expect(await restarted.end(s1)).toEqual({ kind: "ended" });
  expect(place.neighbors.slotChanges.told).toBe(1);
  expect(await restarted.request(s2)).toEqual({ kind: "granted" });
});

test("an end that comes while the request is late", async () => {
  const place = installation();
  const slots = place.create();
  const gate = Promise.withResolvers<void>();
  const holding = place.neighbors.configurationHold.whileUnchanged(() => gate.promise);
  const late = slots.request(s1);

  expect(await slots.end(s1)).toEqual({ kind: "ended" });
  gate.resolve();
  await holding;
  expect(await late).toEqual({ kind: "ended" });
  expect(inForce(place)).toEqual([]);
});

describe.each<{
  what: string;
  isGranted: boolean;
  act: (slots: Slots) => Promise<{ kind: string }>;
  /** What is recorded after each write, from none. */
  states: readonly string[];
}>([
  {
    what: "granting",
    isGranted: false,
    act: (slots) => slots.request(s1),
    states: ["unknown", "granted"],
  },
  {
    what: "ending",
    isGranted: true,
    act: (slots) => slots.end(s1),
    states: ["granted", "ending", "ended"],
  },
  {
    what: "ending what nobody asked for",
    isGranted: false,
    act: (slots) => slots.end(s1),
    states: ["unknown", "ended"],
  },
])("$what", ({ isGranted, act, states }) => {
  test.each(states.map((_, last) => last))(
    "a fall after %i writes, and once more",
    async (last) => {
      const place = installation();
      if (isGranted) await place.create().request(s1);
      Object.assign(place.writes, { done: 0, last });
      await act(place.create()).catch(() => undefined);
      expect(place.writes.done).toBe(last);

      Object.assign(place.writes, endless());
      const restarted = place.create();
      expect(await restarted.read(s1)).toEqual({ kind: states[last] });
      expect(await act(restarted)).toEqual({ kind: states.at(-1) });
      expect([...place.kept.keys()]).toEqual(["s1"]);
      expect(place.writes.done).toBe(states.length - 1 - last);
    },
  );
});

test("what frees no slot gives no hint", async () => {
  const { neighbors, create } = installation();
  const slots = create();
  await slots.end(s2);
  await slots.end(s2);
  await slots.request(s1);
  await slots.end({ ...s1, owner: s2.owner });
  expect(neighbors.slotChanges.told).toBe(0);
});

type Crossing = {
  readonly event: string;
  readonly happens: (place: Installation) => unknown;
  /** Just before this call, it still gives `before`. */
  readonly until: string;
  readonly before: object;
};

const unavailable = (code: string) => ({ kind: "unavailable", reason: { code } });
/** As an `apply`, which waits while the Configuration is held. */
const configure =
  (...providers: readonly SandboxProvider[]) =>
  ({ neighbors: { configurationHold, sandboxProviders } }: Installation) =>
    configurationHold.change(() => void (sandboxProviders.values = { providers }));

const crossings: readonly Crossing[] = [
  {
    event: "the capacity goes from 1 to 0",
    happens: configure(lizard("main", 0)),
    until: "configurationHold.whileUnchanged",
    before: unavailable("no-slot"),
  },
  {
    event: "the provider leaves the Configuration",
    happens: configure(),
    until: "configurationHold.whileUnchanged",
    before: unavailable("no-slot"),
  },
  {
    event: "another owner asks for the last slot",
    happens: (place) => place.create().request(s2),
    until: "configurationHold.whileUnchanged",
    before: unavailable("no-slot"),
  },
  {
    event: "the same identity ends",
    happens: (place) => place.create().end(s1),
    until: "capacity.update",
    before: { kind: "ended" },
  },
  {
    event: "a stop begins",
    happens: ({ neighbors }) => void (neighbors.operatingCondition.isStopping = true),
    until: "operatingCondition.check",
    before: unavailable("withheld"),
  },
];

/** Asks for the last slot. Just before the call number `at`, or never, something happens. */
async function cross(at: number, happens: Crossing["happens"]) {
  const place = installation();
  const outside = AsyncLocalStorage.snapshot();
  const calls: string[] = [];
  let happening: unknown;
  const slots = place.create(
    (port, name) =>
      new Proxy(port, {
        get:
          (target, method) =>
          (...values: unknown[]) => {
            if (calls.push(`${name}.${String(method)}`) === at + 1) {
              happening = outside(() => happens(place));
            }
            return (Reflect.get(target, method) as (...all: unknown[]) => unknown).apply(
              target,
              values,
            );
          },
      }),
  );
  const answer = await slots.request(s1);
  await happening;
  return { calls, answer, granted: inForce(place) };
}

test.each(crossings)("$event, just before each call of `request`", async (crossing) => {
  const { happens, until, before } = crossing;
  const { calls } = await cross(-1, happens);
  const last = calls.indexOf(until);
  expect(last).toBeGreaterThan(0);

  for (const [at, call] of calls.entries()) {
    const { answer, granted } = await cross(at, happens);
    const expected = at <= last ? before : { kind: "granted" };
    expect({ call, answer }).toMatchObject({ call, answer: expected });
    expect(granted.includes("s1")).toBe(answer.kind === "granted");
    expect(granted.length).toBeLessThanOrEqual(1);
  }
});

test("whether the Installation is stopping is asked last, and then there is only one transaction", async () => {
  const { calls } = await cross(-1, () => {});
  expect(calls.slice(-2)).toEqual(["operatingCondition.check", "capacity.update"]);
});
