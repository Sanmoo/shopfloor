import { describe, expect, test } from "vitest";
import { endless } from "../doubles/writes.ts";
import { type Place, r1, requested, s1 } from "./installation.ts";

const S1 = { resource: "S1" };

/** `r1` was offered at 10:00:00, commands ran there, and everybody knows it. */
async function used() {
  const place = await requested();
  await place.round();
  await place.round();
  await place.round();
  expect(await place.sandboxes.request(r1)).toMatchObject({ kind: "ready" });
  place.kept.set("S1", { ...place.kept.get("S1")!, isUsed: true });
  return place;
}
type Process = Pick<ReturnType<Place["create"]>, "sandboxes" | "preservation">;

const day = 24 * 60 * 60_000;
const machineOf = ({ world }: Pick<Place, "world">) => world.instances.get("i-1")!;
const slotOf = ({ allocations }: Pick<Place, "allocations">) => allocations.get("s1")!.state;

const use = { of: "use", release: ({ sandboxes }: Process) => sandboxes.releaseUse(S1) } as const;
const preservation = {
  of: "preservation",
  release: (process: Process) => process.preservation.release(S1),
} as const;

describe.each([
  { first: use, last: preservation },
  { first: preservation, last: use },
])("the $first.of goes away first, and then the $last.of", ({ first, last }) => {
  test("the first one ends nothing, also with the slot ending; the last one begins the end in its own record", async () => {
    const place = await used();
    const { kept, writes, world, slots, sandboxes, round, clock } = place;
    await first.release(place);
    await first.release(place);
    expect(await sandboxes.request(r1)).toEqual({ kind: "ready", resource: "S1" });
    expect(await slots.end(s1)).toEqual({ kind: "ending" });
    await clock.advance(day);
    await round();
    expect(place.due()).toEqual([]);
    expect(kept.get("S1")).toMatchObject({ openProtections: [last.of], ending: null });
    expect([world.ends, machineOf(place).state]).toEqual([[], "running"]);

    writes.done = 0;
    writes.last = 1;
    expect(await last.release(place)).toEqual({ kind: "released" });
    expect(kept.get("S1")).toMatchObject({ openProtections: [], ending: { sendings: [] } });
    Object.assign(writes, endless());
    const ending = kept.get("S1")!;
    await clock.advance(1000);
    await last.release(place);
    await first.release(place);
    // To repeat it does not begin the end again.
    expect(kept.get("S1")).toBe(ending);

    await round();
    expect(world.ends).toHaveLength(1);
    await clock.advance(10_000);
    await round();
    await round();
    expect([machineOf(place).state, slotOf(place)]).toEqual(["deleted", "ended"]);
  });

  test.each(["stopped", "deleted"] as const)(
    "of one that was found %s: the slot is taken until the last one, and what is left is erased",
    async (state) => {
      const place = await used();
      const { kept, world, slots, situation, round } = place;
      machineOf(place).state = state;
      await situation.verify(S1);
      await slots.end(s1);
      await first.release(place);
      await round();
      expect([slotOf(place), world.ends]).toEqual(["ending", []]);
      expect(kept.get("S1")).toMatchObject({ openProtections: [last.of] });

      await last.release(place);
      await round();
      expect(slotOf(place)).toBe("ended");
      expect(kept.get("S1")).toMatchObject({ openProtections: [], ending: null });
      expect(world.ends).toHaveLength(state === "stopped" ? 1 : 0);
      await round();
      expect([...place.due(), ...place.notices()]).toEqual([]);
    },
  );
});

test("after the last one the request does not give that sandbox any more, and in the end it is gone", async () => {
  const place = await used();
  const { sandboxes, round, clock } = place;
  await use.release(place);
  await preservation.release(place);
  expect(await sandboxes.request(r1)).toEqual({
    kind: "wait",
    reason: {
      code: "cessation-unconfirmed",
      text: "O provedor não confirmou o fim da Sandbox.",
    },
  });
  await round();
  await clock.advance(10_000);
  await round();
  expect(await sandboxes.request(r1)).toMatchObject({
    kind: "failed",
    reason: { code: "vanished" },
  });
  // The slot is still of the same work, which may have another sandbox.
  expect(slotOf(place)).toBe("granted");
  expect(await sandboxes.request({ ...r1, id: "r2" })).toMatchObject({
    reason: { code: "creating" },
  });
});

test("the protections of a sandbox that was not offered are nobody's to release", async () => {
  const place = await requested();
  const before = place.kept.get("S1");
  for (const { release } of [use, preservation]) {
    await expect(release(place)).rejects.toThrow("the sandbox S1 was never offered");
  }
  expect(place.kept.get("S1")).toBe(before);
  await expect(place.sandboxes.releaseUse({ resource: "S9" })).rejects.toThrow(
    "there was never a sandbox S9",
  );
});

test("an open episode does not hold, nor let go of, anything by itself", async () => {
  const place = await used();
  const { kept, clock } = place;
  await place.preservation.openEpisode({ ...S1, episode: "e1" });
  await use.release(place);
  await clock.advance(day);
  expect(place.due()).toEqual([]);
  await place.preservation.closeEpisode({ ...S1, episode: "e1" });
  await clock.advance(day);
  expect(place.due()).toEqual([]);
  expect(kept.get("S1")).toMatchObject({ openProtections: ["preservation"] });
});
