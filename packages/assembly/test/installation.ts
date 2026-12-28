import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  openInstallation,
  type Administration,
  type Installation,
} from "@factory/administration/module";
import { controlledClock } from "@factory/shared/controlled-clock";
import { type TestContext, vi } from "vitest";
import { runController } from "../src/controller.ts";
import { modules, type Modules } from "../src/modules.ts";

/** A `config.yaml` that the Release accepts. */
export const example = `version: 1
definition:
  repository: acme/factory-definition
  branch: main
  apply: explicit
githubApp:
  id: 123456
  privateKey: github-app.pem
sandboxProviders:
  - name: main
    type: lizard
    capacity: 1
    key: lizard-key
    project: prj_123
`;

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
  const clock = controlledClock("2026-12-24T10:00:00.000Z");
  /** What went to the error output. */
  const lines: string[] = [];
  let administration: Administration;
  const ofTheRelease: Modules = {
    ...modules,
    async create(context, open) {
      const created = await modules.create(context, open);
      administration = created.administration;
      return created;
    },
  };

  /** `stop`: the signal of the host, as soon as the Controller listens to it, which is when it calls `onStop`. `onCrash`: receives
   *  how to throw what nobody catches. */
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
    let listener: (() => void) | undefined;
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
      { ...ofTheRelease, ...change.modules },
    );
    const started = () => vi.waitUntil(() => listener, { interval: 1, timeout: 5000 });
    return { code, started, stop: async () => (await started())() };
  }

  return {
    root,
    clock,
    lines,
    /** The lines of the log, without the instant. */
    logged: () =>
      lines
        .filter((line) => line.startsWith("{"))
        .map((line) => {
          const { at: _, ...entry } = JSON.parse(line) as Record<string, unknown>;
          return entry;
        }),
    start,
    /** From the start to the confirmed stop, with `work` in between. */
    live: async (
      change?: Parameters<typeof start>[0],
      work: (administration: Administration) => Promise<unknown> = async () => {},
    ) => {
      const { code, started, stop } = start(change);
      const run = async () => {
        await started();
        await work(administration);
        await stop();
      };
      await Promise.race([code, run()]);
      return await code;
    },
  };
}
