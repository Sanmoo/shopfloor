import { expect, test } from "vitest";
import type { Waiting } from "../../src/domain/reason.ts";
import { markedKey } from "../doubles/provider-world.ts";
import {
  type Both,
  constructing,
  i1,
  i2,
  imageOf,
  minute,
  names,
  twoSlots,
  until,
} from "./image-steps.ts";
import { during, type Place, r1, requested, s1, waits } from "./installation.ts";

const issuesIn = async ({ resourceAttention }: Pick<Both, "resourceAttention">) =>
  (await resourceAttention.list()).issues.map(({ code, message, since }) => [
    code,
    message.includes("por cota") ? "limit" : message,
    since.slice(11, 19),
  ]);
const imageLimit = "image-construction-blocked";

/** The script ends, and the provider has no room for what it made. */
async function unsaved() {
  const place = await constructing();
  place.world.saving = "limit";
  await place.round();
  expect(await issuesIn(place)).toEqual([[imageLimit, "limit", "10:00:00"]]);
  return place;
}

test("what cannot be saved is one issue, also through the constructions that begin again", async () => {
  const place = await unsaved();
  const { world, prepared } = place;
  const seen = new Set<string>();
  await until(place, () => {
    const [, image] = [...prepared][1]!;
    seen.add(JSON.stringify(image.preparation.blocked));
    return world.received.length === 2;
  });
  expect([...seen]).toEqual([
    JSON.stringify({ cause: "provider-limit", since: "2026-12-28T10:00:00.000Z" }),
  ]);
  expect(await issuesIn(place)).toEqual([[imageLimit, "limit", "10:00:00"]]);

  // There is room now, and the object takes a while to be usable.
  Object.assign(world, { saving: "works", usableAfterSeconds: 600 });
  const { length } = world.saved;
  await until(place, () => world.saved.length > length);
  expect(names(place)).toEqual(["advance"]);
  expect(await issuesIn(place)).toEqual([]);
});

test.each([0, 60])(
  "the answer of what is saved is lost: solved when the object is there, usable in %i seconds",
  async (usableAfterSeconds) => {
    const place = await unsaved();
    Object.assign(place.world, { saving: "its answer is lost", usableAfterSeconds });
    await place.round();
    expect(await issuesIn(place)).toEqual([[imageLimit, "limit", "10:00:00"]]);
    await place.round();
    expect(await issuesIn(place)).toEqual([]);
  },
);

test("what was saved may not have arrived: nothing says that there was room", async () => {
  const place = await unsaved();
  place.world.saving = "does not arrive";
  await place.round();
  await place.round();
  expect(names(place)).toEqual(["advance"]);
  expect(await issuesIn(place)).toEqual([[imageLimit, "limit", "10:00:00"]]);
  await place.clock.advance(5 * minute);
  await place.round();
  expect(await issuesIn(place)).toEqual([]);
});

test("the key is refused while an image is constructed: until it works again", async () => {
  const place = await constructing();
  place.world.projects.clear();
  await place.round();
  const refused = [imageLimit, "O Provedor main recusou a chave.", "10:00:00"];
  expect(await issuesIn(place)).toEqual([refused]);
  await place.clock.advance(minute);
  place.world.projects.set(markedKey, "prj_123");
  await place.round();
  expect(await issuesIn(place)).toEqual([]);
});

test("it is constructed again after the limit, and refused: there is nothing to try again", async () => {
  const place = await unsaved();
  const { world, prepared } = place;
  await until(place, () => world.received.length === 2);
  world.work.exitCode = 1;
  await until(place, () => [...prepared][1]![1].preparation.state === "refused");
  expect(await issuesIn(place)).toEqual([]);
});

test("nobody tries again when the slot ends, and there is nothing to solve", async () => {
  const place = await unsaved();
  await place.slots.end(s1);
  expect(await issuesIn(place)).toEqual([]);
});

test("another owner takes the step over: the wait begins with it", async () => {
  const place = await constructing(twoSlots);
  place.world.saving = "limit";
  await place.round();
  await place.slots.end(s1);
  await until(place, () => [...place.kept.values()].every(({ outcome }) => outcome !== null));
  await place.images.obtain(i2);
  expect(await issuesIn(place)).toEqual([]);
});

test("an image that is over has nothing to solve", async () => {
  const place = await unsaved();
  place.world.saving = "failure";
  await place.round();
  expect(await issuesIn(place)).toEqual([]);
  expect(await place.images.obtain(i1)).toMatchObject({ kind: "failed" });
});

/** The image of W1 was constructed and verified. */
async function ready(change?: (place: Place) => void) {
  const place = await constructing(change);
  await until(place, () => imageOf(place).preparation.state === "ready");
  expect(await place.images.obtain(i1)).toMatchObject({ kind: "ready" });
  return { ...place, time: place.clock.now().toString().slice(11, 19) };
}

const unreachable: Readonly<
  Record<Exclude<Waiting, "withheld" | "provider-limit">, [string, (place: Place) => unknown]>
> = {
  "key-missing": [
    "O arquivo da chave do Provedor main falta ou não é privado.",
    ({ keys }) => keys.clear(),
  ],
  "key-refused": ["O Provedor main recusou a chave.", ({ world }) => world.projects.clear()],
  "other-account": [
    "A chave do Provedor main é de outra conta.",
    ({ world }) => world.projects.set(markedKey, "prj_999"),
  ],
  "provider-silent": ["O Provedor main não responde.", ({ world }) => void (world.isDown = true)],
};
test.each(Object.entries(unreachable))(
  "%s, and the image was ready: until it can be read",
  async (reason, [message, happens]) => {
    const place = await ready();
    const { images, clock, keys, world, time } = place;
    happens(place);
    const issue = [imageLimit, message, time];
    expect(await images.obtain(i1)).toMatchObject(waits(reason));
    expect(await issuesIn(place)).toEqual(reason === "provider-silent" ? [] : [issue]);
    await clock.advance(10 * minute);
    // Also when nobody asks again meanwhile.
    expect(await issuesIn(place)).toEqual([issue]);
    await images.obtain(i1);
    expect(await issuesIn(place)).toEqual([issue]);
    world.isDown = false;
    keys.set("lizard-key", markedKey);
    world.projects.set(markedKey, "prj_123");
    expect(await images.obtain(i1)).toMatchObject({ kind: "ready" });
    expect(await issuesIn(place)).toEqual([]);
  },
);

test("the image was ready, and who asked for it leaves: the wait begins with the next one", async () => {
  const place = await ready(twoSlots);
  place.keys.clear();
  await place.images.obtain(i1);
  const [[, message]] = (await issuesIn(place)) as [[string, string]];
  await place.slots.end(s1);
  expect(await issuesIn(place)).toEqual([]);
  await place.clock.advance(minute);
  await place.images.obtain(i2);
  const time = place.clock.now().toString().slice(11, 19);
  expect(await issuesIn(place)).toEqual([[imageLimit, message, time]]);
});

test("two ask in turns for an image that cannot be read: since the first time", async () => {
  const place = await ready(twoSlots);
  place.world.isDown = true;
  for (const request of [i1, i2, i1]) {
    await place.images.obtain(request);
    await place.clock.advance(5 * minute);
  }
  const silent = [imageLimit, "O Provedor main não responde.", place.time];
  expect(await issuesIn(place)).toEqual([silent]);
});

test("no room for a sandbox: one issue through the tries, also while one is on its way", async () => {
  const place = await requested();
  const { world, clock } = place;
  world.creation = "limit";
  const limit = ["sandbox-creation-blocked", "limit", "10:00:00"];
  await place.round();
  expect(await issuesIn(place)).toEqual([limit]);
  await clock.advance(minute);
  const said: unknown[] = [];
  during(world.provider, "create", async () => said.push(await issuesIn(place)));
  await place.round();
  expect(said).toEqual([[limit]]);
  expect(await issuesIn(place)).toEqual([limit]);
  world.isDown = true;
  await place.round();
  expect(await issuesIn(place)).toEqual([limit]);

  // Nobody knows whether this one was created, and the next look says that nobody creates.
  Object.assign(world, { isDown: false, creation: "does not arrive" });
  await place.round();
  await clock.advance(10_000);
  await place.round();
  expect(await issuesIn(place)).toEqual([]);
});

test("nobody knows whether it was created, and the key is gone: it is not for lack of room", async () => {
  const place = await requested();
  const { world, clock, keys } = place;
  world.creation = "limit";
  await place.round();
  world.creation = "its answer is lost";
  await clock.advance(minute);
  await place.round();
  keys.clear();
  await clock.advance(10_000);
  expect(await place.round()).toEqual([{ waitSeconds: 60 }]);
  expect(await issuesIn(place)).toEqual([]);
});

test("there is room again: solved as soon as the sandbox is created", async () => {
  const place = await requested();
  place.world.creation = "limit";
  await place.round();
  place.world.creation = "works";
  await place.round();
  expect(names(place)).toEqual(["open"]);
  expect(await issuesIn(place)).toEqual([]);
});

test("the key works again: solved when the creation leaves, and not when it is answered", async () => {
  const place = await requested();
  const { world, keys, clock } = place;
  keys.clear();
  await place.round();
  expect(await issuesIn(place)).toHaveLength(1);
  keys.set("lizard-key", markedKey);
  await clock.advance(minute);
  const said: unknown[] = [];
  during(world.provider, "create", async () => said.push(await issuesIn(place)));
  await place.round();
  expect(said).toEqual([[]]);
});

test("the file of the key is back, and the provider is silent: the issue is not of the key any more", async () => {
  const place = await requested();
  const { world, keys, clock, sandboxes, slots } = place;
  await place.round();
  await place.round();
  expect(await sandboxes.request(r1)).toMatchObject({ kind: "ready" });
  keys.clear();
  await slots.end(s1);
  await place.round();
  await clock.advance(10 * minute);
  const text = "O arquivo da chave do Provedor main falta ou não é privado.";
  expect(await issuesIn(place)).toEqual([["sandbox-cessation-unconfirmed", text, "10:00:00"]]);
  keys.set("lizard-key", markedKey);
  world.isDown = true;
  await place.round();
  const unconfirmed =
    "Uma Sandbox que ninguém mais usa pode continuar ligada, com custo, e segura a Vaga.";
  expect(await issuesIn(place)).toEqual([
    ["sandbox-cessation-unconfirmed", unconfirmed, "10:00:00"],
  ]);
});

test("a sandbox that cannot be opened without its key", async () => {
  const place = await requested();
  await place.round();
  place.keys.clear();
  await place.round();
  const text = "O arquivo da chave do Provedor main falta ou não é privado.";
  expect(await issuesIn(place)).toEqual([["sandbox-creation-blocked", text, "10:00:00"]]);
  place.keys.set("lizard-key", markedKey);
  await place.round();
  expect(await issuesIn(place)).toEqual([]);
});

test("the slot ends before the key is back: nobody opens the sandbox, and only its end is due", async () => {
  const place = await requested();
  await place.round();
  place.keys.clear();
  await place.round();
  expect(await issuesIn(place)).toHaveLength(1);
  await place.slots.end(s1);
  expect(await issuesIn(place)).toEqual([]);
});
