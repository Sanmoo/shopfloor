import { expect, test } from "vitest";
import { begun, owner, s1, withSlot } from "./resources.ts";

const w2 = { type: "work", unit: "W2" } as const;
const files = [
  { path: "setup/a.sh", content: Buffer.from("true"), executable: true },
  { path: "Dockerfile", content: Buffer.from("FROM ubuntu"), executable: false },
];
const obtaining = { owner, slot: "s1", files, supersedes: null };

test("an image goes on alone: constructed, saved and verified, and the next work finds it ready", async (t) => {
  const place = await withSlot(t);
  const { clock, world, neighbors, records, logged, module } = place;
  const { execution, engineering } = neighbors.resourceChanges;
  Object.assign(world.work, { scriptSeconds: 170, verificationSeconds: 220 });
  world.usableAfterSeconds = 10;
  const asks = async (request: object) => await module.images.obtain({ ...obtaining, ...request });
  // 10:00:00.
  expect(await asks({})).toMatchObject({ reason: { code: "constructing" } });
  await begun(place);
  const context = world.instances.get("i-1")!.program.folders.get("/build/context")!.toString();
  for (const inside of ["FROM ubuntu", "the program"]) expect(context).toContain(inside);
  await clock.advance(180_000);
  // The auxiliary that constructed is still ending: only after it another one verifies.
  expect(await asks({})).toMatchObject({ reason: { code: "verifying" } });
  await clock.advance(10_000);
  const [constructed, verified] = [...world.instances.values()];
  expect([constructed?.state, verified?.state]).toEqual(["deleted", "running"]);
  execution.received.length = 0;
  const pending = () => records.read.all("SELECT is_pending FROM images");
  expect(pending()).toEqual([{ is_pending: 1 }]);
  await clock.advance(220_000);
  expect(pending()).toEqual([{ is_pending: 0 }]);
  expect([execution.received, engineering.received.at(-1)]).toEqual([[owner], owner]);
  const answer = await asks({});
  expect(answer).toMatchObject({ kind: "ready", image: { preparation: 1 } });
  expect(world.received).toMatchObject([
    { at: "2026-12-28T10:00:00.000Z", auxiliary: true, from: "construction", owner },
    {
      at: "2026-12-28T10:03:10.000Z",
      auxiliary: true,
      from: { snapshot: `snap-of-${world.saved[0]!.object}` },
      owner,
    },
  ]);
  const mark = records.read.one("SELECT mark FROM installation")!["mark"];
  expect(world.saved).toEqual([
    {
      at: "2026-12-28T10:02:50.000Z",
      object: expect.stringMatching(new RegExp(`^factory-${String(mark)}-[0-9a-f-]{36}$`)),
    },
  ]);

  await clock.advance(10_000);
  await module.slots.end(s1);
  await module.slots.request({ id: "s2", owner: w2 });
  await clock.advance(24 * 3600_000);
  const sent = world.received.length;
  expect(await asks({ owner: w2, slot: "s2", files: files.toReversed() })).toEqual(answer);
  expect(world.received).toHaveLength(sent);
  if (answer.kind !== "ready") throw new Error(answer.kind);
  const request = { id: "r2", owner: w2, slot: "s2", image: answer.image };
  await module.sandboxes.request(request);
  await clock.advance(0);
  expect(await module.sandboxes.request(request)).toMatchObject({ kind: "ready" });
  expect(world.received.at(-1)).toMatchObject({ auxiliary: false });
  expect(logged).toEqual([]);
});

test("the slot ends with the script under way: in 50 seconds its auxiliary is over, and the slot is free", async (t) => {
  const place = await withSlot(t);
  const { clock, world, logged, module } = place;
  world.work.scriptSeconds = 1500;
  const answer = await module.images.obtain(obtaining);
  expect(answer).toMatchObject({ reason: { code: "constructing" } });
  await begun(place);
  await clock.advance(1000_000);
  expect(await module.slots.end(s1)).toEqual({ kind: "ending" });
  await clock.advance(50_000);
  expect(world.instances.get("i-1")!.state).toBe("deleted");
  expect(await module.slots.read(s1)).toEqual({ kind: "ended" });
  expect(logged).toEqual([
    {
      code: "image-step-stopped",
      image: expect.any(String),
      detail: "nobody waits for it any more",
    },
  ]);
  await clock.advance(3600_000);
  expect(world.instances.size).toBe(1);
  expect(world.saved).toEqual([]);
});
