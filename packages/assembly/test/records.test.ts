import type * as promises from "node:fs/promises";
import { cp, mkdir, readdir, readFile, stat, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { expect, test, vi, type TestContext } from "vitest";
import { modules } from "../src/modules.ts";
import type { ModuleRecords } from "../src/records.ts";
import { contentOf, example, installationFor } from "./installation.ts";

// The real disk, whose process may fall: after `last` steps, nothing else reaches it.
const disk = vi.hoisted(() => ({
  steps: [] as string[],
  last: Number.POSITIVE_INFINITY,
  step<T>(name: string, run: () => T): T {
    if (disk.steps.length === disk.last) throw new Error("the process fell");
    disk.steps.push(name);
    return run();
  },
}));

vi.mock("node:fs/promises", async (importOriginal) => {
  const real = await importOriginal<typeof promises>();
  const mocked = {
    mkdir: async (path: string, options: { mode: number }) =>
      disk.step(`create ${path}`, () => real.mkdir(path, options)),
    // To write a file, and to sync a folder.
    open: async (path: string, flags?: string, mode?: number) =>
      disk.step(`${flags ? "write" : "sync"} ${path}`, () => real.open(path, flags, mode)),
    rename: async (from: string, to: string) =>
      disk.step(`move ${from} ${to}`, () => real.rename(from, to)),
    rm: async (path: string, options: object) =>
      disk.step(`remove ${path}`, () => real.rm(path, options)),
  };
  return { ...real, ...mocked };
});

/** The process may also fall before the database of a module. */
const fallingIn = (module: ModuleRecords) => ({
  ...module,
  createRecords: (directory: string) =>
    disk.step(`create ${directory}`, () => module.createRecords(directory)),
});
const falling = {
  records: Object.fromEntries(
    Object.entries(modules.records).map(([name, module]) => [name, fallingIn(module)]),
  ),
};

type Installation = Awaited<ReturnType<typeof installationFor>>;

/** Starts, and the process falls after `last` steps. `steps`: the ones that happened. */
async function startAndFall(
  installation: Installation,
  release: string,
  last = Number.POSITIVE_INFINITY,
) {
  Object.assign(disk, { steps: [], last });
  const code = await installation.live({ release, modules: falling });
  disk.last = Number.POSITIVE_INFINITY;
  return { code, steps: disk.steps };
}

/**
 * The steps in which the process falls: up to the new records in their place. Every module repeats the steps of the
 * first one, and its own package proves what it does when it opens.
 */
function fallsIn(steps: readonly string[]) {
  const first = Object.keys(modules.records)[0];
  const end = steps.findIndex((step) => step.startsWith("move") && step.endsWith("/records")) + 1;
  return [...steps.keys()].filter((index) => {
    const module = /\/records\.new\/([a-z]+)$/.exec(steps[index]!)?.[1];
    return index <= end && (module === undefined || module === first);
  });
}

const newRecords = [
  "administration/records.db",
  "definition/records.db",
  "engineering/records.db",
  "execution/records.db",
  "resources/records.db",
  "state.json",
  "steering/records.db",
];

test("new records, with a fall at every step, and the start that comes after it", async (t) => {
  const { code, steps } = await startAndFall(await installationFor(t), "0.1.0");
  expect(code).toBe(0);
  const left = new Set<string>();

  for (const last of fallsIn(steps)) {
    const installation = await installationFor(t);
    const { root } = installation;
    const building = join(root, "records.new");
    expect(await startAndFall(installation, "0.1.0", last)).toMatchObject({ code: 1 });

    const hasRecords = existsSync(join(root, "records"));
    expect(existsSync(join(root, "records", "state.json"))).toBe(hasRecords);
    if (existsSync(building)) {
      left.add("records.new");
      await writeFile(join(building, "of the fall"), "");
    }

    expect(await installation.live()).toBe(0);
    expect(await readdir(root)).toEqual(["config.yaml", "records", "run"]);
    expect(Object.keys(await contentOf(join(root, "records")))).toEqual(newRecords);
  }
  expect(left).toEqual(new Set(["records.new"]));
});

/** Records of 0.1.0, already closed, with a revision and a window of the provider. */
async function closedRecords(t: TestContext) {
  const installation = await installationFor(t);
  const records = join(installation.root, "records");
  await installation.live({}, async ({ configurationApplication }) => {
    const applied = await configurationApplication.apply({ command: { id: "1-1", author: "ops" } });
    expect(applied).toMatchObject({ kind: "applied" });
  });
  const file = join(records, "state.json");
  const state = JSON.parse(await readFile(file, "utf8")) as object;
  await writeFile(file, JSON.stringify({ ...state, closedAt: "2026-12-26T18:00:00.000Z" }));
  await writeFile(join(records, "provider-limits.json"), '{"format":1,"windows":[]}');
  return { ...installation, records, before: await contentOf(records) };
}
const archiveAs = "0.1.0-2026-12-24T10:00:00.000Z";

test("closed records of another Release, with a fall at every step, and the start that comes after it", async (t) => {
  const closed = await closedRecords(t);
  const { before } = closed;
  /** The same records in another folder: to make them again at every step is most of the time of the test. */
  async function copied() {
    const installation = await installationFor(t);
    await cp(closed.records, join(installation.root, "records"), { recursive: true });
    return installation;
  }
  const { code, steps } = await startAndFall(await copied(), "0.2.0");
  expect(code).toBe(0);

  for (const last of fallsIn(steps)) {
    const installation = await copied();
    const { root } = installation;
    const records = join(root, "records");
    const archived = join(root, "archive", archiveAs);
    await startAndFall(installation, "0.2.0", last);
    // In one place or in the other, and always whole.
    expect(await contentOf(existsSync(archived) ? archived : records)).toEqual(before);

    let view: unknown;
    const start = installation.live({ release: "0.2.0" }, async ({ configurationView }) => {
      view = await configurationView.view();
    });
    expect(await start).toBe(0);
    expect(view).toMatchObject({ revision: null });
    expect(await contentOf(archived)).toEqual(before);
    expect(await readdir(root)).toEqual(["archive", "config.yaml", "records", "run"]);
    expect(Object.keys(await contentOf(records))).toEqual(newRecords);
  }
});

test("with a refused `config.yaml`, the closed records stay where they are", async (t) => {
  const { root, before, records, start } = await closedRecords(t);
  await writeFile(join(root, "config.yaml"), example.replace("lizard", "other"));

  expect(await start({ release: "0.2.0" }).code).toBe(2);
  expect(await readdir(root)).toEqual(["config.yaml", "records", "run"]);
  expect(await contentOf(records)).toEqual(before);
});

test("what is already in the archive is never replaced", async (t) => {
  const { root, before, records, start } = await closedRecords(t);
  const archived = join(root, "archive", archiveAs);
  await mkdir(archived, { recursive: true, mode: 0o700 });
  await writeFile(join(archived, "state.json"), "older");

  expect(await start({ release: "0.2.0" }).code).toBe(1);
  expect(await contentOf(archived)).toEqual({ "state.json": Buffer.from("older").toString("hex") });
  expect(await contentOf(records)).toEqual(before);
});

test("what the assembly creates is only of the user", async (t) => {
  const { root, live } = await closedRecords(t);
  await live({ release: "0.2.0" });

  const modeOf = async (path: string) => ((await stat(join(root, path))).mode & 0o777).toString(8);
  expect(await modeOf("archive")).toBe("700");
  expect(await modeOf("records")).toBe("700");
});

test("a folder only moves with what is inside already on disk, and the move too", async (t) => {
  const installation = await closedRecords(t);
  const { steps } = await startAndFall(installation, "0.2.0");

  const shown = steps.map((step) =>
    step.replaceAll(`${installation.root}/`, "").replace(/\.[\w-]+\.tmp/, "a copy"),
  );
  expect(shown).toEqual([
    "create archive",
    `move records archive/${archiveAs}`,
    "sync archive",
    `sync ${installation.root}`,
    "remove records.new",
    "create records.new",
    "create records.new/administration",
    "sync records.new/administration",
    "create records.new/definition",
    "sync records.new/definition",
    "create records.new/resources",
    "sync records.new/resources",
    "create records.new/execution",
    "sync records.new/execution",
    "create records.new/engineering",
    "sync records.new/engineering",
    "create records.new/steering",
    "sync records.new/steering",
    "write records.new/a copy",
    "move records.new/a copy records.new/state.json",
    "sync records.new",
    "move records.new records",
    `sync ${installation.root}`,
    "create records/definition/contents",
    "sync records/definition",
    "create records/execution/contents",
    "sync records/execution",
    "create records/steering/contents",
    "sync records/steering",
    "remove records/definition/incoming",
    "remove records/resources/transfers",
    "create records/resources/transfers",
    "remove records/execution/outgoing",
    "remove records/engineering/incoming",
    "create records/engineering/repositories",
    "create records/engineering/incoming",
    "remove run/controller.sock",
  ]);
});
