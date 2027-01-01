import { existsSync, mkdirSync } from "node:fs";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  openInstallation,
  type Installation,
  type Lifecycle,
} from "@factory/administration/module";
import { runCli, type Need } from "@factory/cli/module";
import { createDatabase, databaseVersion } from "@factory/shared/sqlite";
import { type TestContext, vi } from "vitest";
import { runController } from "../src/controller.ts";
import { openForCli } from "../src/for-cli.ts";
import { type Adapters, modules, type Context, type Modules } from "../src/modules.ts";
import { steppedClock } from "./time.ts";

/** A `config.yaml` that the Release accepts. The App is the one whose comments the GitHub of `github-world.ts` gives to the Factory. */
export const example = `version: 1
definition:
  repository: acme/factory-definition
  branch: main
  apply: explicit
githubApp:
  id: 1
  privateKey: github-app.pem
sandboxProviders:
  - name: main
    type: lizard
    capacity: 1
    key: lizard-key
    project: prj_123
`;

const nothing: Lifecycle = {
  recover: async () => {},
  start: () => {},
  stop: async () => {},
  close: () => {},
};

/** Of a machine that can isolate the agents. To ask the real one takes a process, and the tests of the installed Release do it. */
const serves = async () => [];
const here: typeof modules = { ...modules, machineChecks: serves };

/** The modules of the Release, and one of the test after them, which has a database. `exposed`: what the CLI may call. */
export const withAnother = (
  create: (context: Context) => object,
  exposed: readonly string[] = [],
) => ({
  modules: {
    exposed,
    machineChecks: serves,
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

/** Every file below the folder, with its content. */
export async function contentOf(folder: string): Promise<Record<string, string>> {
  const found = await readdir(folder, { recursive: true, withFileTypes: true });
  const files = found.filter((entry) => entry.isFile()).map((e) => join(e.parentPath, e.name));
  const read = async (path: string) => [path.slice(folder.length + 1), await readFile(path, "hex")];
  return Object.fromEntries(await Promise.all(files.sort().map(read)));
}

/** A folder of the system, with an accepted `config.yaml`, and the start of a Release over it. */
export async function installationFor(t: TestContext) {
  const root = await mkdtemp(join(tmpdir(), "assembly-"));
  t.onTestFinished(() => rm(root, { recursive: true }));
  await writeFile(join(root, "config.yaml"), example);
  const clock = steppedClock("2026-12-24T10:00:00.000Z");
  const socket = join(root, "run", "controller.sock");
  /** What went to the error output. */
  const lines: string[] = [];
  type Created = Awaited<ReturnType<typeof modules.create>>;
  let administration: Created["administration"];
  let definition: Created["definition"];
  let resources: Created["resources"];
  let execution: Created["execution"];
  let engineering: Created["engineering"];
  let steering: Created["steering"];
  /** What is in the place of what is outside of this process, for who is created from then on. */
  const adapters: { -readonly [Name in keyof Adapters]?: Adapters[Name] } = {};
  const forCli: Modules = {
    ...here,
    create: (context, open) => modules.create(context, open, adapters),
  };
  const ofTheRelease = {
    ...here,
    async create(context, open) {
      const created = await modules.create(context, open, adapters);
      ({ administration, definition, resources, execution, engineering, steering } = created);
      return created;
    },
  } satisfies Modules;

  /** `started`: it attends the CLI. `stop`: the signal of the host, as soon as it can, until the stop is confirmed. `onStop`: the Controller began to listen to that
   *  signal. `onCrash`: receives how to throw what nobody catches. */
  function start(
    change: {
      release?: string;
      modules?: Partial<Modules>;
      installation?: Partial<Installation>;
      onStop?: () => void;
      onCrash?: (crash: (error: unknown) => void) => void;
    } = {},
  ) {
    const { release = "0.1.0" } = change;
    const chosen = { ...ofTheRelease, ...change.modules };
    let listener: (() => void) | undefined;
    let isConfirmed = false;
    const installation = openInstallation({ root, release, clock });
    const code = runController(
      {
        root,
        release,
        clock,
        installation: { ...installation, ...change.installation },
        write: (line) => lines.push(line),
        onStop(stop) {
          change.onStop?.();
          listener = stop;
        },
        onCrash: change.onCrash ?? (() => {}),
      },
      {
        ...chosen,
        create(context, open) {
          const exit = (result: "confirmed") => {
            isConfirmed = true;
            context.exit(result);
          };
          return chosen.create({ ...context, exit }, open);
        },
      },
    );
    const hasStarted = () => existsSync(socket) && listener;
    const started = async () => {
      const found = await vi.waitUntil(hasStarted, { interval: 1, timeout: 5000 });
      return found as () => void;
    };
    const stop = async () => {
      (await started())();
      // Who has a part in the stop is only asked in the round after the one that tells it.
      while (!isConfirmed && !t.signal.aborted) await clock.advance(2000);
    };
    return { code, started, stop };
  }

  return {
    root,
    clock,
    socket,
    lines,
    adapters,
    /** The lines of the log, without the instant. */
    logged: () =>
      lines
        .filter((line) => line.startsWith("{"))
        .map((line) => {
          const { at: _, ...entry } = JSON.parse(line) as Record<string, unknown>;
          return entry;
        }),
    start,
    /** The module of the last Controller. */
    execution: () => execution,
    /** What a line of the CLI does, in the place of a process of its own. */
    open: (needs: Need, change: { release?: string; modules?: Modules } = {}) => {
      const { release = "0.1.0" } = change;
      const installation = openInstallation({ root, release, clock });
      const write = (line: string) => lines.push(line);
      return openForCli(
        { root, release, clock, installation, write },
        { needs, seconds: 30 },
        change.modules ?? forCli,
      );
    },
    /** A line of the CLI, as it is typed, in this process, and what a person sees. */
    line: async (line: string, release = "0.1.0") => {
      const installation = openInstallation({ root, release, clock });
      const deps = {
        root,
        release,
        clock,
        installation,
        write: (text: string) => lines.push(text),
      };
      const said = { out: "", err: "" };
      const ended = await runCli({
        args: line.split(" ").slice(1),
        root,
        release,
        author: "ops",
        folder: () => root,
        preparation: installation.preparation,
        open: (request) => openForCli(deps, request, forCli),
        out: (text) => (said.out += `${text}\n`),
        err: (text) => (said.err += `${text}\n`),
        widths: { out: null, err: null },
      });
      return { ...ended, ...said };
    },
    /** From the start to the confirmed stop, with `work` in between. */
    live: async (
      change?: Parameters<typeof start>[0],
      work: (
        administration: Created["administration"],
        definition: Created["definition"],
        resources: Created["resources"],
        execution: Created["execution"],
        engineering: Created["engineering"],
        steering: Created["steering"],
      ) => Promise<unknown> = async () => {},
    ) => {
      const { code, started, stop } = start(change);
      let worked: Promise<unknown> | undefined;
      const run = async () => {
        await started();
        worked = work(administration, definition, resources, execution, engineering, steering);
        await worked;
        await stop();
      };
      await Promise.race([code, run()]);
      // The Controller may have ended in the middle of it, and what it still had to check counts.
      await worked;
      return await code;
    },
  };
}

/** A folder with the program that goes in an image: in a worktree, nobody compiled it. */
export async function sandboxProgramsFor(t: TestContext): Promise<string> {
  const folder = await mkdtemp(join(tmpdir(), "assembly-"));
  t.onTestFinished(() => rm(folder, { recursive: true }));
  await mkdir(join(folder, "linux-amd64"));
  await writeFile(join(folder, "linux-amd64/factory-sandbox"), "the program");
  return folder;
}

/** The only programs of the machine are these scripts. */
export async function onlyPrograms(t: TestContext, programs: Record<string, string>) {
  const folder = await mkdtemp(join(tmpdir(), "assembly-"));
  t.onTestFinished(() => rm(folder, { recursive: true }));
  for (const [name, script] of Object.entries(programs)) {
    await writeFile(join(folder, name), `#!/bin/sh\n${script}\n`, { mode: 0o700 });
  }
  vi.stubEnv("PATH", folder);
  t.onTestFinished(() => void vi.unstubAllEnvs());
}
