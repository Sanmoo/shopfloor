import { mkdirSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { openInstallation, type Lifecycle } from "@factory/administration/module";
import { createDatabase, databaseVersion } from "@factory/shared/sqlite";
import { assert, describe, expect, test, vi } from "vitest";
import { modules, type Context, type Modules } from "../src/modules.ts";
import { openModules } from "../src/opening.ts";
import { installationFor } from "./installation.ts";

const nothing: Lifecycle = {
  recover: async () => {},
  start: () => {},
  stop: async () => {},
  close: () => {},
};

/** The modules of the Release, and one of the test after them. */
const withAnother = (create: (context: Context) => Partial<Lifecycle>) => ({
  modules: {
    records: {
      ...modules.records,
      another: {
        createRecords(directory: string) {
          mkdirSync(directory);
          createDatabase(join(directory, "records.db"), ["CREATE TABLE a (b TEXT) STRICT"]);
        },
        recordsVersion: (directory: string) => ({
          found: databaseVersion(join(directory, "records.db")),
          expected: 1,
        }),
      },
    },
    async create(context, open) {
      const created = await modules.create(context, open);
      const another = await open("another", async () => ({ ...nothing, ...create(context) }));
      return { ...created, another };
    },
  } satisfies Modules,
});

/** Nobody else has it any more. */
async function expectFreeLock(
  root: string,
  clock: Parameters<typeof openInstallation>[0]["clock"],
) {
  const lock = await openInstallation({ root, release: "0.1.0", clock }).lock("cli");
  assert(lock.kind === "held");
  lock.release();
}

const sqliteError = (message: string, errcode: number) =>
  Object.assign(new Error(message), { code: "ERR_SQLITE_ERROR", errcode });
const full = sqliteError("database or disk is full", 13);

describe("ends with 1", () => {
  test("an exception that nobody expected", async (t) => {
    const { root, clock, logged, start } = await installationFor(t);
    const recover = () => Promise.reject(new Error("broken"));

    expect(await start(withAnother(() => ({ recover }))).code).toBe(1);
    expect(logged().at(-1)).toMatchObject({
      code: "controller-crashed",
      error: expect.stringContaining("Error: broken\n    at ") as string,
    });
    await expectFreeLock(root, clock);
  });

  test("a failure of SQLite, in any module", async (t) => {
    const { logged, start } = await installationFor(t);
    const failing = withAnother(({ logOf }) => ({
      start: () => logOf("another")({ code: "operation-failed", error: full }),
    }));

    expect(await start(failing).code).toBe(1);
    expect(logged().at(-1)).toEqual({ code: "storage-failed", module: "assembly" });
  });

  test("a whole database that does not open without space", async (t) => {
    const { root, clock, logged, start } = await installationFor(t);
    const failing = withAnother(() => {
      throw full;
    });

    expect(await start(failing).code).toBe(1);
    expect(logged().at(-1)).toEqual({
      code: "storage-failed",
      module: "assembly",
      file: "records/another/records.db",
      reason: "Error: database or disk is full",
    });
    await expectFreeLock(root, clock);
  });

  test("a CLI that has the lock for 30 s", async (t) => {
    const { root, clock, logged, lines, start } = await installationFor(t);
    const other = openInstallation({ root, release: "0.1.0", clock });
    const held = await other.lock("cli");
    assert(held.kind === "held");
    let since: number | undefined;
    const { code } = start({
      installation: {
        lock(holder) {
          since = clock.elapsed();
          return other.lock(holder);
        },
      },
    });
    let hasEnded = false;
    const end = code.finally(() => (hasEnded = true));

    await vi.waitUntil(() => since !== undefined, { interval: 1, timeout: 5000 });
    await clock.advance(29_500);
    expect(hasEnded).toBe(false);
    await clock.advance(500);
    expect(await end).toBe(1);
    held.release();

    const reason = `Um comando \`factory\` está com a Instalação há mais de 30 s (processo ${process.pid}).`;
    expect(lines.at(-2)).toBe(reason);
    expect(logged().at(-1)).toEqual({
      code: "lock-busy",
      module: "assembly",
      pid: process.pid,
      reasons: [reason],
    });
  });
});

test("an SQL that is wrong is of the code, and not of the storage", async (t) => {
  const { logged, start } = await installationFor(t);
  const recover = () => Promise.reject(sqliteError("no such column: nope", 1));

  expect(await start(withAnother(() => ({ recover }))).code).toBe(1);
  expect(logged().at(-1)).toMatchObject({
    code: "controller-crashed",
    error: expect.stringContaining("no such column: nope\n    at ") as string,
  });
});

test("an index that SQLite finds damaged is also a damaged database", async (t) => {
  const { logged, start } = await installationFor(t);
  const damaged = withAnother(() => {
    throw sqliteError("database disk image is malformed", 779);
  });

  expect(await start(damaged).code).toBe(2);
  expect(logged().at(-1)).toMatchObject({ code: "start-refused" });
});

const eight = [
  "administration",
  "definition",
  "resources",
  "execution",
  "engineering",
  "steering",
  "retrospective",
  "experimentation",
] as const;

/** Eight modules that write down what they are asked, but for what `change` replaces. */
function noting(
  notes: string[],
  change: (
    context: Context,
  ) => Partial<Record<(typeof eight)[number], Partial<Lifecycle>>> = () => ({}),
): Modules {
  return {
    records: {},
    async create(context, open) {
      const note = (what: string, name: string) => notes.push(`${what} ${name}`);
      const created = [];
      for (const name of eight) {
        const module = await open(name, async () => {
          note("create", name);
          return {
            recover: async () => void note("recover", name),
            start: () => void note("start", name),
            stop: async () => void note("stop", name),
            close: () => void note("close", name),
            stopRequested: () => context.exit("confirmed"),
            ...change(context)[name],
          };
        });
        created.push([name, module] as const);
      }
      note("mode", context.mode);
      return { administration: created[0]![1], ...Object.fromEntries(created) };
    },
  };
}
const each = (what: string, names: readonly string[] = eight) =>
  names.map((name) => `${what} ${name}`);
const backwards = eight.toReversed();

test("everyone goes through a stage before the first one enters the next", async (t) => {
  const { live } = await installationFor(t);
  const notes: string[] = [];

  const onStop = () => void notes.push("listen to the host");
  expect(await live({ modules: noting(notes), onStop })).toBe(0);
  expect(notes).toEqual([
    ...each("create"),
    "mode controller",
    ...each("recover"),
    "listen to the host",
    ...each("start"),
    ...each("stop", backwards),
    ...each("close", backwards),
  ]);
});

test("in the mode `cli`, nobody recovers nor starts", async (t) => {
  const { root, clock } = await installationFor(t);
  await mkdir(join(root, "records"));
  const notes: string[] = [];
  {
    await using ending = new AsyncDisposableStack();
    const context = { root, release: "0.1.0", clock, logOf: () => () => {}, exit: () => {} };
    await openModules(noting(notes), { ...context, mode: "cli" }, ending);
  }
  expect(notes).toEqual([...each("create"), "mode cli", ...each("close", backwards)]);
});

test("the exit waits 10 s for an operation that does not end, and goes on", async (t) => {
  const { root, clock, start } = await installationFor(t);
  const notes: string[] = [];
  const stuck = {
    stop() {
      notes.push("stop experimentation");
      return new Promise<void>(() => {});
    },
  };
  const controller = start({ modules: noting(notes, () => ({ experimentation: stuck })) });
  await controller.stop();
  const stopped = each("stop", backwards);
  await vi.waitUntil(() => notes.at(-1) === stopped.at(-1), { interval: 1, timeout: 5000 });

  await clock.advance(9_999);
  expect(notes.at(-1)).toBe(stopped.at(-1));
  await clock.advance(1);
  expect(await controller.code).toBe(0);
  expect(notes.slice(-16)).toEqual([...stopped, ...each("close", backwards)]);
  await expectFreeLock(root, clock);
});

describe("after the confirmed stop, the code is 0", () => {
  test("a module that fails to stop does not cut the others, nor one that fails to close", async (t) => {
    const { clock, logged, start } = await installationFor(t);
    const notes: string[] = [];
    const modules = noting(notes, ({ logOf }) => ({
      experimentation: { stop: () => Promise.reject(new Error("no stop")) },
      steering: {
        async stop() {
          await clock.sleep(2000);
          notes.push("worked steering");
          logOf("steering")({ code: "operation-failed", error: full });
        },
      },
      resources: {
        close() {
          throw new Error("no close");
        },
      },
    }));
    const controller = start({ modules });
    await controller.stop();
    const isStopping = () => notes.at(-1) === "stop administration";
    await vi.waitUntil(isStopping, { interval: 1, timeout: 5000 });
    await clock.advance(2000);

    expect(await controller.code).toBe(0);
    const closed = backwards.filter((name) => name !== "resources");
    expect(notes.slice(-8)).toEqual(["worked steering", ...each("close", closed)]);
    const failure = (message: string) => ({
      code: "controller-crashed",
      error: expect.stringContaining(message) as string,
    });
    expect(logged()).toMatchObject([
      { code: "controller-starting" },
      failure("no stop"),
      { code: "operation-failed" },
      { code: "storage-failed" },
      failure("no close"),
    ]);
  });

  test("an exception that nobody caught does not change it", async (t) => {
    const { clock, start } = await installationFor(t);
    const notes: string[] = [];
    let crash: ((error: unknown) => void) | undefined;
    const stuck = { stop: () => clock.sleep(5000) };
    const controller = start({
      modules: noting(notes, () => ({ experimentation: stuck })),
      onCrash: (listener) => (crash = listener),
    });
    await controller.stop();
    const isAt = (last: string) =>
      vi.waitUntil(() => notes.at(-1) === last, { interval: 1, timeout: 5000 });
    await isAt("stop administration");
    crash?.(new Error("broken"));

    expect(await controller.code).toBe(0);
    await clock.advance(5000);
    await isAt("close administration");
  });
});
