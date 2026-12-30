import { expect, test } from "vitest";
import { resourcesFor } from "./resources.ts";

const owner = { type: "work", unit: "W1" } as const;
const r1 = { id: "r1", owner, slot: "s1", image: { image: "m1", preparation: 1 } };

test("the sandbox of a work, from the slot to `ready`", async (t) => {
  const { clock, world, records, logged, images, open } = resourcesFor(t);
  images.create("m1", {
    aggregate: { provider: "main", preparation: { number: 1, snapshot: "snap-1" } },
    answer: { kind: "ready" },
  });
  const module = await open();
  await module.slots.request({ id: "s1", owner });
  world.bootSeconds = 3;
  expect(await module.sandboxes.request(r1)).toMatchObject({ reason: { code: "creating" } });
  await clock.advance(3000);
  const { resource, program } = world.instances.get("i-1")!;
  expect(program.hellos).toEqual(["2026-12-28T10:00:00.000Z", "2026-12-28T10:00:02.000Z"]);
  expect(await module.sandboxes.request(r1)).toMatchObject({ reason: { code: "creating" } });

  await clock.advance(60_000);
  expect(program.hellos.slice(2)).toEqual(["2026-12-28T10:00:04.000Z"]);
  expect(await module.sandboxes.request(r1)).toEqual({ kind: "ready", resource });
  const mark = records.read.one("SELECT mark FROM installation")!["mark"];
  expect(world.received).toEqual([
    {
      at: "2026-12-28T10:00:00.000Z",
      project: "prj_123",
      region: "us-east-1",
      size: "small",
      resource,
      mark,
      owner,
      auxiliary: false,
      from: { snapshot: "snap-1" },
    },
  ]);
  expect(logged).toEqual([]);
});
