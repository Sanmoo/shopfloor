import { internalFailure } from "@factory/shared/retry";
import { expect, test } from "vitest";
import { owe } from "../../src/domain/events.ts";
import type { Run } from "../../src/domain/run.ts";
import { finished } from "../finished.ts";
import { invocation } from "../invocation.ts";
import { type Place, preparing, start } from "./preparing.ts";

const steering = "events/r1/steering";
const engineering = "events/r1/engineering";
const released = (run: Run, allocation: string) =>
  owe(run, start, { kind: "environment-released", allocation });
/** Two slots were released before the end, and nobody heard of anything. */
function over() {
  const place = preparing();
  const { run, set } = place;
  const invocations = [invocation({ id: "i7" })];
  set(finished(released(released({ ...run(), invocations }, "a1"), "a2"), "concluded"));
  return place;
}
type Controller = ReturnType<Place["controller"]>;
const deliver = async ({ deliver: { plan } }: Controller, object: string) =>
  await plan(object).due[0]!.run(new AbortController().signal);
const numbers = (heard: readonly { readonly number: number }[]) =>
  heard.map(({ number }) => number);

test("the requester does not answer seven times: what comes after waits, comes in order, and Engineering does not wait", async () => {
  const place = over();
  const { steering: heard, ofEngineering } = place;
  heard.events.failures = 7;
  const controller = place.controller();
  expect(controller.deliver.objects()).toEqual([steering, engineering]);
  for (let times = 0; times < 7; times++) {
    // For as long as it takes: after the last interval, the same one again.
    expect(controller.deliver.plan(steering).due).toMatchObject([
      { name: "deliver", mark: "1", series: internalFailure },
    ]);
    await expect(deliver(controller, steering)).rejects.toThrow("not recorded");
  }
  await deliver(controller, engineering);
  expect(numbers(ofEngineering.received)).toEqual([3]);
  expect(controller.deliver.objects()).toEqual([steering]);
  for (const mark of ["1", "2", "3"]) {
    expect(controller.deliver.plan(steering).due).toMatchObject([{ mark }]);
    await deliver(controller, steering);
  }
  expect(numbers(heard.events.received)).toEqual([1, 2]);
  expect(heard.endings.received).toEqual(ofEngineering.received);
  expect(controller.deliver.objects()).toEqual([]);
  expect(controller.deliver.plan(steering).due).toEqual([]);
});

test("the Controller stops while nobody answers: it does not wait, and nothing counts as heard", async () => {
  const place = over();
  place.steering.events.environmentReleased = () => new Promise(() => undefined);
  const { plan } = place.controller().deliver;
  const stopping = new AbortController();
  const told = plan(steering).due[0]!.run(stopping.signal);
  stopping.abort();
  await told;
  expect(plan(steering).due).toMatchObject([{ mark: "1" }]);
});

test.each([
  [steering, engineering],
  [engineering, steering],
])(
  "the last one to hear of the end is %s, after %s: nothing of the run is left but its record",
  async (last, first) => {
    const place = over();
    place.set({ owed: place.run().owed.slice(2) });
    const { kept, files } = place;
    const others = ["run/r1", "run/r1/0", "invocation/i7", steering, engineering];
    for (const object of [...others, "queues", "run/r2"])
      kept.failed.set(`${object} work`, { times: 7, isTold: true });
    files.write("records/harness/r1/pi/state", "x");
    files.write("records/harness/r2/pi/state", "x");
    const controller = place.controller();
    // Both are being told at the same time.
    const [one, other] = [deliver(controller, first), deliver(controller, last)];
    await one;
    expect(place.run().owed.length + kept.failed.size).toBeGreaterThan(0);
    await other;
    expect(place.run()).toMatchObject({ outcome: "concluded", owed: [] });
    expect([...kept.failed.keys()]).toEqual(["queues work", "run/r2 work"]);
    expect([...files.texts.keys()]).toEqual(["records/harness/r2/pi/state"]);
  },
);

test("a run that goes on keeps what its agents share, also when everybody heard of everything", async () => {
  const place = preparing();
  place.set(released(place.run(), "a1"));
  place.files.write("records/harness/r1/pi/state", "x");
  await deliver(place.controller(), steering);
  expect(place.run()).toMatchObject({ lastEvent: 1, owed: [] });
  expect(place.files.texts.size).toBe(1);
});

test("a damaged record holds only its own run", () => {
  const place = over();
  place.kept.damaged.add("r1");
  expect(place.controller().deliver.objects()).toEqual([]);
});
