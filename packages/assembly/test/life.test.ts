import { existsSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { openInstallation, type Lifecycle } from "@factory/administration/module";
import { assert, describe, expect, test, vi } from "vitest";
import type { Context, Modules } from "../src/modules.ts";
import { openModules } from "../src/opening.ts";
import { installationFor, withAnother } from "./installation.ts";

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
const malformed = sqliteError("database disk image is malformed", 11);

test("the log says that it attends the CLI once it does", async (t) => {
  const { lines, live, socket } = await installationFor(t);
  const push = lines.push.bind(lines);
  const attends: boolean[] = [];
  vi.spyOn(lines, "push").mockImplementation((line) => {
    if (line.includes("controller-started")) attends.push(existsSync(socket));
    return push(line);
  });
  expect(await live()).toBe(0);
  expect(attends).toEqual([true]);
});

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

  test.for([full, malformed])("a failure of SQLite, in any module: $message", async (error, t) => {
    const { logged, start } = await installationFor(t);
    const failing = withAnother(({ logOf }) => ({
      start: () => logOf("another")({ code: "operation-failed", error }),
    }));

    expect(await start(failing).code).toBe(1);
    expect(logged().filter(({ code }) => code === "storage-failed")).toEqual([
      { code: "storage-failed", module: "assembly", reason: `Error: ${error.message}` },
    ]);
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

/** Eight modules that write down what they are asked, but for what `change` replaces. `lacking`: tells what the applied Definition needs, and is not here. */
function noting(
  notes: string[],
  change: (
    context: Context,
  ) => Partial<Record<(typeof eight)[number], Partial<Lifecycle>>> = () => ({}),
  lacking: () => Promise<readonly string[]> = async () => [],
): Modules {
  return {
    exposed: [],
    records: {},
    machineChecks: async () => [],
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
            async appliedDefinitionChecks() {
              notes.push("check the applied Definition");
              return await lacking();
            },
            ...change(context)[name],
          };
        });
        created.push([name, module] as const);
      }
      note("mode", context.mode);
      const all = Object.fromEntries(created);
      const [administration, , , execution, engineering] = created.map(([, module]) => module);
      return {
        ...all,
        administration: administration!,
        execution: execution!,
        engineering: engineering!,
      };
    },
  };
}
const each = (what: string, names: readonly string[] = eight) =>
  names.map((name) => `${what} ${name}`);
const backwards = eight.toReversed();

test("everyone goes through a stage before the first one enters the next", async (t) => {
  const { socket, live } = await installationFor(t);
  const notes: string[] = [];
  let isAttending: boolean | undefined;
  const last = {
    start() {
      notes.push("start experimentation");
      isAttending = existsSync(socket);
    },
  };

  const onStop = () => void notes.push("listen to the host");
  const modules = noting(notes, () => ({ experimentation: last }));
  expect(await live({ modules, onStop })).toBe(0);
  // An act could write a file that `recover` would sweep.
  expect(isAttending).toBe(false);
  expect(notes).toEqual([
    ...each("create"),
    "mode controller",
    "check the applied Definition",
    ...each("recover"),
    "listen to the host",
    ...each("start"),
    ...each("stop", backwards),
    ...each("close", backwards),
  ]);
});

test("without what the applied Definition needs, nobody recovers nor starts, and the reasons are said", async (t) => {
  const { logged, live } = await installationFor(t);
  const notes: string[] = [];
  const reasons = ["Falta um programa."];
  const onStop = () => void notes.push("listen to the host");
  const modules = noting(notes, undefined, async () => reasons);
  expect(await live({ modules, onStop })).toBe(2);
  expect(logged().at(-1)).toEqual({ code: "start-refused", module: "assembly", reasons });
  expect(notes).toEqual([
    ...each("create"),
    "mode controller",
    "check the applied Definition",
    ...each("close", backwards),
  ]);
});

test("the database of Definition may turn out to be damaged only when the applied one is read", async (t) => {
  const { logged, live } = await installationFor(t);
  const modules = noting([], undefined, () => Promise.reject(malformed));
  expect(await live({ modules })).toBe(2);
  expect(logged().at(-1)).toMatchObject({
    code: "start-refused",
    reasons: [expect.stringContaining("`records/definition/records.db`") as string],
  });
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
      { code: "controller-started" },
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
