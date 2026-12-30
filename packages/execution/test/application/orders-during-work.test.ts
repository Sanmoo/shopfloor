import { describe, expect, test } from "vitest";
import type { Level } from "../../src/api/types.ts";
import { occurrence, sandbox } from "../invocation.ts";
import { definition, type Place, preparing } from "./preparing.ts";

type Controller = ReturnType<Place["controller"]>;
type Order = (controller: Controller, place: Place) => Promise<unknown>;

const setLevel =
  (version: number, level: Level): Order =>
  ({ runControl }) =>
    runControl.setLevel({ run: "r1", version, level });
const installation =
  (isStopping: boolean): Order =>
  ({ installationChanges }, { condition }) => {
    condition.isStopping = isStopping;
    return installationChanges.changed();
  };
/** What Resources says of the sandbox, `sb1`. */
const becomes =
  (kind: "alive" | "verifying" | "ceased"): Order =>
  ({ resourceChanges }, { situation }) => {
    situation.situations.set("sb1", { kind });
    return resourceChanges.changed({ owner: { type: "work", unit: "u1" } });
  };

/** Each order, the one that takes it back, and why the activity waits meanwhile. */
const orders = [
  ["suspended", setLevel(1, "suspended"), setLevel(2, "free"), "level"],
  ["interrupted", setLevel(1, "interrupted"), setLevel(2, "free"), "level"],
  ["the Installation stops", installation(true), installation(false), "operating-condition"],
] as const;

const skills = `put skills-builder ${definition.version}`;
/** Everything that is asked until the agent could begin, in order. */
const steps = [
  "authorization",
  "start",
  "declaration 1/1",
  "image a1",
  "sandbox id-1",
  "prepare 1 sandbox-of-id-1",
  "assemble r1/0",
  "put 0 r1",
  skills,
] as const;

/** The order is answered while that step is. */
function meanwhile(place: Place, controller: Controller, step: string, order: Order) {
  place.during.set(step, async () => {
    place.during.clear();
    await order(controller, place);
  });
}

/** The second attempt has its sandbox, without anything in it. */
async function equipping(attempt = 2) {
  const place = preparing({ sandbox: sandbox(), occurrences: [occurrence({ attempt })] });
  await place.startUnit();
  return place;
}

describe.each(orders)("%s", (_name, order, takeBack, code) => {
  test.each<readonly [string, string]>([
    ...steps.map((step) => [step, step] as const),
    // Nothing but the authorization was asked before them.
    ["definition", "start"],
    ["queue of builder", "start"],
    ["queue of spec-reviewer", "start"],
  ])(
    "while the %s is answered: nothing else is asked, and later the same goes on",
    async (step, last) => {
      const place = preparing();
      const controller = place.controller();
      const { look } = controller;
      meanwhile(place, controller, step, order);
      expect(await look()).toBe(60);
      expect(place.calls.at(-1)).toBe(last);
      expect(place.occurrence().attempt).toBe(/^(authorization|start)$/.test(last) ? 0 : 1);
      const asked = place.calls.length;
      expect(await look()).toBe(60);
      expect(place.calls).toHaveLength(asked);
      expect(place.occurrence().delay?.reason.code).toBe(code);

      await takeBack(controller, place);
      expect(await look()).toBe(60);
      expect(new Set(place.calls)).toEqual(new Set(steps));
      expect(place.run()).toMatchObject({
        sandbox: { request: "id-1", resource: "sandbox-of-id-1" },
        stops: [],
        environmentEvents: [],
      });
      expect(place.occurrence()).toMatchObject({
        attempt: 1,
        isAttemptOpen: true,
        declarations: 1,
        delay: null,
        inputs: { sandbox: "sandbox-of-id-1" },
      });
    },
  );

  test("while it waits for an allocation: the need stays open, and is the same one", async () => {
    const place = preparing({ allocation: null });
    const controller = place.controller();
    const { look, provideEnvironment } = controller;
    await look();
    await order(controller, place);
    expect(await look()).toBe(60);
    expect(place.occurrence()).toMatchObject({ attempt: 0, delay: { reason: { code } } });
    await takeBack(controller, place);
    await look();
    const { need, environmentEvents } = place.run();
    expect(environmentEvents).toHaveLength(1);
    await provideEnvironment({ run: "r1", need: need!, allocation: "a1" });
    await look();
    expect(place.occurrence()).toMatchObject({ attempt: 1, isAttemptOpen: true, delay: null });
  });

  test("as the sandbox is about to be left because it takes nothing: the attempt stays open, and the time counts again", async () => {
    const place = await equipping();
    const controller = place.controller();
    const { look } = controller;
    place.operation.disconnect("sb1");
    await look();
    await place.clock.advance(600_000);
    meanwhile(place, controller, "verify", order);
    expect(await look()).toBe(60);
    await look();
    await takeBack(controller, place);
    expect(await look()).toBe(60);
    expect(place.run().sandbox).toEqual(sandbox());
    expect(place.occurrence()).toMatchObject({
      attempt: 2,
      isAttemptOpen: true,
      delay: { reason: { code: "sandbox-silent" }, since: "2026-12-30T10:10:00.000Z" },
    });
  });
});

const inSandbox = ["prepare 2 sb1", "assemble r1/0", "put 0 r1", skills];
const preparations = ({ calls }: Place) =>
  calls.filter((call) => !/^(authorization|start|verify)$/.test(call));

/** `asked`: how many calls were made until there. */
describe.each([
  ["authorization", 1],
  ["start", 2],
  ["definition", 2],
  ["queue of spec-reviewer", 2],
  ...inSandbox.map((step, index) => [step, 3 + index] as const),
] as const)("a notice while the %s is answered", (step, asked) => {
  const done = ["authorization", "start", ...inSandbox].slice(0, asked);

  test("the sandbox does not answer: nothing else goes there, and later the same goes on", async () => {
    const place = await equipping();
    const controller = place.controller();
    const { look } = controller;
    meanwhile(place, controller, step, becomes("verifying"));
    expect(await look()).toBe(60);
    expect(await look()).toBe(60);
    expect(preparations(place)).toEqual(done.slice(2));
    expect(place.occurrence().delay?.reason.code).toBe("sandbox-silent");

    await becomes("alive")(controller, place);
    expect(await look()).toBe(60);
    expect(new Set(preparations(place))).toEqual(new Set(inSandbox));
    expect(place.run()).toMatchObject({ sandbox: sandbox(), stops: [] });
    expect(place.occurrence()).toMatchObject({
      attempt: 2,
      isAttemptOpen: true,
      delay: null,
      inputs: { sandbox: "sb1" },
    });
  });

  test("the sandbox ceased: the attempt fails once, and the next one asks for another sandbox", async () => {
    const place = await equipping();
    const controller = place.controller();
    const { look } = controller;
    meanwhile(place, controller, step, becomes("ceased"));
    expect(await look()).toBeUndefined();
    expect(place.calls).toEqual(done);
    expect(place.run()).toMatchObject({ sandbox: sandbox({ isLost: true }), stops: [] });
    expect(place.occurrence()).toMatchObject({
      attempt: 2,
      isAttemptOpen: false,
      delay: null,
      inputs: null,
    });
    expect(await look()).toBeNull();

    // Somebody left it.
    place.set({ sandbox: null });
    expect(await look()).toBe(60);
    const requests = place.calls.filter((call) => call.startsWith("sandbox"));
    expect(requests).toEqual([`sandbox ${place.run().sandbox!.request}`]);
    expect(place.occurrence()).toMatchObject({ attempt: 3, isAttemptOpen: true, delay: null });
  });
});

test("the sandbox ceased, and the answer would make it wait: the stop says why, and no delay does", async () => {
  const place = await equipping(3);
  const controller = place.controller();
  place.engineering.readable = false;
  meanwhile(place, controller, "prepare 3 sb1", becomes("ceased"));
  expect(await controller.look()).toBeUndefined();
  expect(place.run().stops).toMatchObject([{ causes: [{ code: "attempts-exhausted" }] }]);
  expect(place.occurrence().delay).toBeNull();
});
