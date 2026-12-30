import { expect, test } from "vitest";
import { begun, withSlot } from "./resources.ts";

const files = [{ path: "Dockerfile", content: Buffer.from("FROM ubuntu"), executable: false }];

test("an image is refused, to every work, until the team asks to verify it again", async (t) => {
  const place = await withSlot(t);
  const { clock, world, records, logged, module } = place;
  const { images, slots } = module;
  Object.assign(world.work, { scriptSeconds: 180, exitCode: 1, errors: "Dockerfile:4" });
  /** Of that work, in a slot of its own. */
  const asks = async (unit: string, slot: string, supersedes: object | null = null) =>
    await images.obtain({
      owner: { type: "work", unit },
      slot,
      files,
      supersedes: supersedes as Parameters<typeof images.obtain>[0]["supersedes"],
    });
  async function takes(unit: string, slot: string, before: { unit: string; slot: string }) {
    await slots.end({ id: before.slot, owner: { type: "work", unit: before.unit } });
    await clock.advance(60_000);
    const request = { id: slot, owner: { type: "work", unit } as const };
    expect(await slots.request(request)).toMatchObject({ kind: "granted" });
  }

  expect(await asks("W1", "s1")).toMatchObject({ reason: { code: "constructing" } });
  await begun(place);
  await clock.advance(180_000);
  const refused = await asks("W1", "s1");
  expect(refused).toMatchObject({
    kind: "refused",
    image: { preparation: 1 },
    refusal: { type: "construction-failed", output: "Dockerfile:4", minutes: null },
  });
  if (refused.kind !== "refused") throw new Error(refused.kind);

  await takes("W4", "s4", { unit: "W1", slot: "s1" });
  expect(await asks("W4", "s4")).toEqual(refused);
  expect(world.received).toHaveLength(1);

  await takes("W1", "s5", { unit: "W4", slot: "s4" });
  Object.assign(world.work, { exitCode: 0 });
  expect(await asks("W1", "s5", refused.image)).toMatchObject({ reason: { code: "constructing" } });
  await begun(place);
  await clock.advance(200_000);
  const ready = { kind: "ready", image: { ...refused.image, preparation: 2 } };
  expect(await asks("W1", "s5", refused.image)).toEqual(ready);
  expect(records.read.all("SELECT is_pending FROM images")).toEqual([{ is_pending: 0 }]);
  await clock.advance(60_000);
  const running = [...world.instances.values()].filter(({ state }) => state === "running");
  expect(running).toEqual([]);
  expect(logged).toEqual([]);
});
