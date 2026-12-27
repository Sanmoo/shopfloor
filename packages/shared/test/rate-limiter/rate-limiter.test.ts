import { mkdir, mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { controlledClock } from "../../src/controlled-clock/index.ts";
import type * as files from "../../src/files/index.ts";
import type { Log } from "../../src/log/index.ts";
import { openRateLimiter, readWindows, type RateLimiter } from "../../src/rate-limiter/index.ts";

// The real disk, whose writes a test may hold.
const disk = vi.hoisted(() => ({ written: [] as string[], before: async () => {} }));
vi.mock("../../src/files/index.ts", async (importOriginal) => {
  const real = await importOriginal<typeof files>();
  const writeDurably: typeof files.writeDurably = async (path, content) => {
    disk.written.push(String(content));
    await disk.before();
    await real.writeDurably(path, content);
  };
  return { ...real, writeDurably };
});

const at = (time: string) => `2026-12-24T${time}.000Z`;
const ms = (time: string) => Temporal.Instant.from(at(time)).epochMilliseconds;
const minute = 60_000;
const credential = "github:1";
const none = { windows: [] };

let folder: string;
let file: string;
let clock: ReturnType<typeof controlledClock>;
let logged: Parameters<Log>[0][];
const open = () => openRateLimiter({ file, clock, log: (entry) => logged.push(entry) });
const stored = async () => JSON.parse(await readFile(file, "utf8")) as unknown;
const closeBucket = (limiter: RateLimiter, until?: number) =>
  limiter.close({ credential, bucket: "core", sentAt: ms("10:00:00"), until });
const closeAll = (limiter: RateLimiter, sentAt: number, until?: number) =>
  limiter.close({ credential, bucket: null, sentAt, until });

beforeEach(async () => {
  folder = await mkdtemp(join(tmpdir(), "rate-limiter-"));
  file = join(folder, "provider-limits.json");
  clock = controlledClock(at("10:00:00"));
  logged = [];
  Object.assign(disk, { written: [], before: async () => {} });
});
afterEach(async () => {
  await rm(folder, { recursive: true });
});

test("the file keeps the windows, and `readWindows` shows the ones still open", async () => {
  const limiter = await open();
  await closeBucket(limiter, ms("10:25:00"));
  await closeAll(limiter, ms("10:00:00"));

  expect(await stored()).toEqual({
    format: 1,
    windows: [
      { credential, bucket: "core", until: at("10:25:00"), signals: 0 },
      { credential, bucket: null, until: at("10:01:00"), signals: 1 },
    ],
  });
  expect((await stat(file)).mode & 0o777).toBe(0o600);
  await clock.advance(minute);
  const windows = [{ credential, bucket: "core", until: at("10:25:00") }];
  expect(await readWindows(file, clock)).toEqual(windows);
  expect(limiter.usage()).toMatchObject({ windows });
});

test("10. an absent or damaged file means no window, and the log says it", async () => {
  await closeBucket(await open(), ms("10:25:00"));
  const content = await readFile(file, "utf8");
  await writeFile(file, content.slice(0, content.length / 2));
  expect((await open()).usage()).toMatchObject(none);
  expect(await readWindows(file, clock)).toEqual([]);
  await writeFile(file, content.replace('"format": 1', '"format": 2'));
  expect((await open()).usage()).toMatchObject(none);

  expect(logged).toEqual([
    { code: "provider-limits-ignored", error: expect.objectContaining({ code: "ENOENT" }) },
    { code: "provider-limits-ignored", error: expect.any(SyntaxError) },
    { code: "provider-limits-ignored", error: new Error(`${file} has an unknown format`) },
  ]);
});

test("a window lasts at most 24 h, also when it is read, and its end is only postponed", async () => {
  const limiter = await open();
  await closeBucket(limiter, Number.POSITIVE_INFINITY);
  const until = "2026-12-25T10:00:00.000Z";
  expect(await stored()).toMatchObject({ windows: [{ until }] });
  await closeBucket(limiter, ms("10:10:00"));
  expect(limiter.usage()).toMatchObject({ windows: [{ until }] });

  clock.set("2026-12-20T10:00:00.000Z");
  expect((await open()).usage()).toMatchObject({
    windows: [{ until: "2026-12-21T10:00:00.000Z" }],
  });
});

test("signals in a row wait 60, 120, 240, 480 and 900 s, across a fall", async () => {
  await closeAll(await open(), ms("10:00:00"));
  const ends = ["10:01:00", "10:03:00", "10:07:00", "10:15:00", "10:30:00", "10:45:00"];
  for (const [index, end] of ends.entries()) {
    const limiter = await open();
    expect(limiter.usage()).toMatchObject({ windows: [{ until: at(end) }] });
    clock.set(at(end));
    if (index < ends.length - 1) await closeAll(limiter, ms(end));
  }
});

test("a window leaves the file when nobody waits for it, and its count is over", async () => {
  const limiter = await open();
  const other = { credential: "github:2", bucket: "core", sentAt: 0 };
  await closeBucket(limiter);
  await closeAll(limiter, ms("10:00:00"));
  await clock.advance(minute);
  await limiter.close({ ...other, until: ms("10:09:00") });
  const bucket = { bucket: "core", signals: 0 };
  expect(await stored()).toMatchObject({ windows: [bucket, { signals: 1 }, {}] });

  await clock.advance(5000);
  await limiter.close({ ...other, until: ms("10:10:00") });
  expect(await stored()).toMatchObject({ windows: [{ signals: 1 }, {}] });
  // Only what was sent from the end of the window on says that the provider accepts again.
  await limiter.answered(credential, ms("10:01:00") - 1);
  expect(await stored()).toMatchObject({ windows: [{ signals: 1 }, {}] });
  await limiter.answered(credential, ms("10:01:00"));
  expect(await stored()).toMatchObject({ windows: [{ credential: "github:2" }] });
});

test("an answer that ends the count does not let the others pass ahead of `periodic`", async () => {
  const limiter = await open();
  await closeAll(limiter, ms("10:00:00"));
  await clock.advance(minute);
  await limiter.answered(credential, ms("10:01:00"));
  await limiter.answered(credential, ms("10:01:00"));

  expect(disk.written).toHaveLength(2);
  const until = (isFirst: boolean) => limiter.closedUntil({ credential, bucket: "core", isFirst });
  expect(until(true)).toBeUndefined();
  expect(String(until(false))).toBe("2026-12-24T10:01:05Z");
  // A late signal of before counts as the first.
  await closeAll(limiter, ms("10:00:30"));
  expect(await stored()).toMatchObject({ windows: [{ until: at("10:02:00"), signals: 1 }] });
});

test("one write at a time, and the next one takes what the memory has when it starts", async () => {
  const limiter = await open();
  const flying = Promise.withResolvers<void>();
  disk.before = () => flying.promise;
  const saved = [closeBucket(limiter, ms("10:05:00"))];
  await vi.waitFor(() => expect(disk.written).toHaveLength(1));
  saved.push(closeBucket(limiter, ms("10:07:00")), closeBucket(limiter, ms("10:09:00")));
  await clock.advance(0);
  expect(disk.written).toHaveLength(1);
  flying.resolve();
  await Promise.all(saved);

  const ends = disk.written.map((text) => /"until": "(.*)"/.exec(text)![1]);
  expect(ends).toEqual([at("10:05:00"), at("10:09:00"), at("10:09:00")]);
});

test("a write that fails does not undo the window, nor hold the next write", async () => {
  const limiter = await open();
  logged = [];
  await mkdir(file);
  await closeBucket(limiter, ms("10:20:00"));
  expect(logged).toEqual([
    { code: "provider-limits-not-saved", error: expect.objectContaining({ code: "EISDIR" }) },
  ]);
  expect(limiter.usage()).toMatchObject({ windows: [{ until: at("10:20:00") }] });
  await rm(file, { recursive: true });
  await closeBucket(limiter, ms("10:30:00"));
  expect(await stored()).toMatchObject({ windows: [{ until: at("10:30:00") }] });
});

test("a signal that aborted before the queue does not wait for a turn", async () => {
  const limiter = await open();
  const { promise, resolve } = Promise.withResolvers<string>();
  const r = { credential, isFirst: false, signal: undefined };
  const busy = [1, 2, 3, 4].map(() => limiter.inTurn(r, () => promise));
  const late = limiter.inTurn({ ...r, signal: AbortSignal.abort() }, async () => "worked");

  expect(await late).toBeUndefined();
  resolve("worked");
  expect(await Promise.all(busy)).toEqual(Array(4).fill("worked"));
});

test("11. usage: what each module spent in the last 60 minutes, and who passed its ceiling", async () => {
  const limiter = await open();
  const call = { credential, bucket: "graphql", module: "steering", units: 215, remaining: 4000 };
  const cycle = { startedAt: at("10:00:00"), endedAt: at("10:00:02"), hourlyCeiling: 400 };
  limiter.cycleEnded("steering", cycle);
  limiter.count({ ...call, purpose: "periodic" });
  await clock.advance(minute);
  limiter.count({ ...call, purpose: "effect", remaining: null });
  expect(limiter.usage().modules[0]).toMatchObject({ aboveCeiling: false });
  limiter.count({ ...call, purpose: "sweep", remaining: 3000 });
  limiter.count({ ...call, module: "engineering", purpose: "on-demand", remaining: 2000 });
  limiter.count({ ...call, bucket: "app", module: null, purpose: null, units: 1, remaining: null });

  const spent = { credential, calls: 1, units: 215 };
  expect(limiter.usage()).toEqual({
    modules: [
      {
        module: "steering",
        lastCycleMilliseconds: 2000,
        hourlyCeiling: 400,
        aboveCeiling: true,
        calls: [
          { ...spent, purpose: "periodic" },
          { ...spent, purpose: "effect" },
          { ...spent, purpose: "sweep" },
        ],
      },
      {
        module: "engineering",
        lastCycleMilliseconds: null,
        hourlyCeiling: null,
        aboveCeiling: false,
        calls: [{ ...spent, purpose: "on-demand" }],
      },
    ],
    credentials: [
      {
        credential,
        buckets: [{ bucket: "graphql", remaining: 2000, readAt: at("10:01:00") }],
        appCalls: 1,
      },
    ],
    windows: [],
  });

  await clock.advance(59 * minute);
  expect(limiter.usage().modules[0]).toMatchObject({ aboveCeiling: false, calls: [{}, {}] });
});
