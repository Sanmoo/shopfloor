import { expect } from "vitest";
import type { Image } from "../../src/domain/image.ts";
import { lizard } from "../neighbors.ts";
import { installation, owner, type Place, waits } from "./installation.ts";

export type Process = ReturnType<Place["create"]>;
export type Both = Place & Process;
export const minute = 60_000;
export const w2 = { type: "work", unit: "W2" } as const;
export const s2 = { id: "s2", owner: w2 };
const files = [{ path: "Dockerfile", content: Buffer.from("FROM ubuntu"), executable: false }];
export const i1 = { owner, slot: "s1", files, supersedes: null };
export const i2 = { ...i1, owner: w2, slot: "s2" };

export const names = ({ due }: Pick<Process, "due">) => due().map(({ name }) => name);
export const imageOf = ({ prepared }: Pick<Place, "prepared">): Image =>
  [...prepared].find(([id]) => id !== "m1")![1];
export const auxiliaries = ({ world }: Pick<Place, "world">) =>
  [...world.instances.values()].map(({ isUploaded, state }) => [
    isUploaded ? "construct" : "verify",
    state,
  ]);

/** Every auxiliary is over, and nothing begins by itself. */
export const isQuiet = ({ kept, due, notices }: Both) =>
  [...kept.values()].every(({ outcome }) => outcome !== null) &&
  due().length === 0 &&
  notices().length === 0;

/** Lets everything happen until `isDone`, and the clock goes on 10 seconds at a time, also while something runs. */
export async function until(place: Both, isDone: () => boolean) {
  let isRunning = false;
  const failures: unknown[] = [];
  for (let turns = 0; isRunning || !isDone(); turns += 1) {
    if (turns > 1000) throw new Error("it never ends");
    if (!isRunning) {
      isRunning = true;
      place
        .round()
        .catch((error: unknown) => failures.push(error))
        .finally(() => (isRunning = false));
    }
    await place.clock.advance(10_000);
    if (failures.length > 0) throw failures[0];
  }
}

/** There are two slots, and W2 has the other. */
export const twoSlots = ({ neighbors, allocations }: Place) => {
  neighbors.sandboxProviders.values = { providers: [lizard("main", 2)] };
  allocations.set("s2", {
    ...s2,
    provider: "main",
    state: "granted",
    since: "2026-12-28T09:00:00.000Z",
  });
};

/** W1 asked for the image, and the instance that constructs is open. */
export async function constructing(change: (place: Place) => void = () => {}) {
  const place = installation();
  change(place);
  const both = { ...place, ...place.create() };
  expect(await both.images.obtain(i1)).toMatchObject(waits("constructing"));
  expect(names(both)).toEqual(["register"]);
  for (const next of ["create", "open", "advance"]) {
    await both.round();
    expect(names(both)).toEqual([next]);
  }
  return both;
}

/** The step inside the auxiliary, which goes on while the test does something else. */
export function advance({ due }: Process) {
  const operation = due().find(({ name }) => name === "advance")!;
  return operation.run();
}
