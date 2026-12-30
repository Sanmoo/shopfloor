import { describe, expect, test } from "vitest";
import type { Level } from "../../src/api/types.ts";
import { type Place, preparing } from "./preparing.ts";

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

/** Each order, the one that takes it back, and why the activity waits meanwhile. */
const orders = [
  ["suspended", setLevel(1, "suspended"), setLevel(2, "free"), "level"],
  ["interrupted", setLevel(1, "interrupted"), setLevel(2, "free"), "level"],
  ["the Installation stops", installation(true), installation(false), "operating-condition"],
] as const;

/** Everything that is asked until the sandbox is ready, in order. */
const steps = ["authorization", "start", "declaration 1/1", "image a1", "sandbox id-1"] as const;

/** The order is answered while that step is. */
function meanwhile(place: Place, controller: Controller, step: string, order: Order) {
  place.during.set(step, async () => {
    place.during.clear();
    await order(controller, place);
  });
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
});
