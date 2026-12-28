import { spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync } from "node:fs";
import { copyFile, mkdir, readdir, symlink, writeFile } from "node:fs/promises";
import { delimiter, dirname, join } from "node:path";
import { openInstallation } from "@factory/administration/module";
import { systemClock } from "@factory/shared/clock";
import { assert, expect, test, vi, type TestContext } from "vitest";
import { isAttending } from "../src/client.ts";
import { installationFor } from "./installation.ts";

const parts = join(import.meta.dirname, "../..");
const programs = [dirname(process.execPath), process.env["PATH"]].join(delimiter);

/** An installed Release, which runs in a process of its own. Without `packages`, it breaks if it looks for any `.ts`. */
async function installedFor(t: TestContext, { hasPackages = true } = {}) {
  const installation = await installationFor(t);
  const { root } = installation;
  const release = join(root, "releases", "0.1.0");
  await mkdir(release, { recursive: true });
  await copyFile(join(parts, "assembly/src/factory.mjs"), join(release, "factory.mjs"));
  await writeFile(join(release, "release.json"), '{ "version": "0.1.0" }');
  if (hasPackages) await symlink(parts, join(release, "packages"));
  await symlink("releases/0.1.0/factory.mjs", join(root, "factory"));

  /** `before`: what runs in the process before the Factory. */
  const run = (before: string, path = programs) => {
    const hook = `--import=data:text/javascript,${encodeURIComponent(before)}`;
    const child = spawn(join(root, "factory"), ["run"], {
      env: { PATH: path, NODE_OPTIONS: hook },
      stdio: ["ignore", "ignore", "pipe"],
    });
    let said = "";
    child.stderr.setEncoding("utf8").on("data", (more: string) => (said += more));
    // After the end of the process and of what it said.
    const closed = once(child, "close");
    t.onTestFinished(async () => {
      if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
      await closed;
    });
    return {
      send: (signal: "SIGTERM" | "SIGINT" | "SIGKILL") => child.kill(signal),
      stopReading: () => child.stderr.destroy(),
      hasSaid: (part: string) =>
        vi.waitUntil(() => said.includes(part), { interval: 5, timeout: 9000 }),
      ended: async () => {
        const [code, signal] = (await closed) as [number | null, string | null];
        return { code, signal, lines: said.trimEnd().split("\n") };
      },
    };
  };
  return { ...installation, run };
}

test.for(["20.19.0", "26.5.1", "26.15.0", "27.15.1"])(
  "Node %s is refused, without loading any `.ts`",
  async (version, t) => {
    const { root, run } = await installedFor(t, { hasPackages: false });
    const versions = `{ ...process.versions, node: "${version}" }`;
    const { code, lines } = await run(
      `Object.defineProperty(process, "versions", { value: ${versions} })`,
    ).ended();

    const reason = `O Node ${version} não serve. A Factory pede \`>= 26.15.1 < 27\`.`;
    const at = expect.stringMatching(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/) as string;
    expect(code).toBe(2);
    expect(lines[1]).toBe(reason);
    expect([lines[0]!, lines[2]!].map((line) => JSON.parse(line) as unknown)).toEqual([
      { code: "controller-starting", at, module: "assembly" },
      { code: "start-refused", reasons: [reason], at, module: "assembly" },
    ]);
    expect(await readdir(root)).toEqual(["config.yaml", "factory", "releases"]);
  },
);

/** When the Factory begins to listen to the signals. */
const onceListening = (work: string) =>
  `process.on("newListener", (name) => { if (name === "SIGINT") setImmediate(() => { ${work} }) })`;
const listening = onceListening('process.stderr.write("listening\\n")');

test("the signal of the host leads to the confirmed stop, also when it is repeated", async (t) => {
  const { run } = await installedFor(t);
  const { hasSaid, send, ended } = run(listening);
  await hasSaid("listening");
  send("SIGINT");
  send("SIGINT");
  expect(await ended()).toMatchObject({ code: 0, signal: null });
});

test("one process attends the CLI, another is refused, and a fall does not keep the next one out", async (t) => {
  const { root, socket, run } = await installedFor(t);
  const attends = () => isAttending({ socket, release: "0.1.0", clock: systemClock });
  const fallen = run("");
  await vi.waitUntil(attends, { timeout: 9000 });
  fallen.send("SIGKILL");
  await fallen.ended();
  expect(existsSync(socket)).toBe(true);

  const first = run("");
  await vi.waitUntil(attends, { timeout: 9000 });
  const second = await run("").ended();
  expect(second.code).toBe(2);
  expect(JSON.parse(second.lines.at(-1)!)).toMatchObject({ code: "start-refused" });
  expect(await attends()).toBe(true);
  first.send("SIGTERM");
  expect(await first.ended()).toMatchObject({ code: 0, signal: null });
  expect(existsSync(socket)).toBe(false);
  expect(await readdir(join(root, "records"))).toEqual(["administration", "state.json"]);
});

test("nobody reads what it says any more: it goes on, and the signal leads to the stop", async (t) => {
  const { run } = await installedFor(t);
  const { hasSaid, stopReading, ended } = run(
    onceListening(`
      const say = () => process.stderr.write("more\\n", (failure) =>
        failure ? process.kill(process.pid, "SIGTERM") : setTimeout(say, 5));
      say();
    `),
  );
  await hasSaid("more");
  stopReading();
  expect(await ended()).toMatchObject({ code: 0, signal: null });
});

test("during the wait for the lock, the signal ends the process, and there are no records", async (t) => {
  const { root, clock, run } = await installedFor(t);
  const held = await openInstallation({ root, release: "0.1.0", clock }).lock("cli");
  assert(held.kind === "held");
  t.onTestFinished(() => held.release());
  // The real program, which also tells when someone asks for the lock.
  const folder = join(root, "programs");
  const asked = join(folder, "asked");
  const script = `#!/bin/sh\n[ "$1" = --version ] || : > '${asked}'\nPATH='${programs}' exec flock "$@"\n`;
  await mkdir(folder);
  await writeFile(join(folder, "flock"), script, { mode: 0o700 });

  const { send, ended } = run("", [folder, programs].join(delimiter));
  await vi.waitUntil(() => existsSync(asked), { interval: 5, timeout: 9000 });
  send("SIGTERM");
  expect(await ended()).toMatchObject({ code: null, signal: "SIGTERM" });
  expect(await readdir(root)).not.toContain("records");
});

test("what nobody caught ends the process with 1, and says why", async (t) => {
  const { run } = await installedFor(t);
  const { code, lines } = await run(onceListening('throw new Error("broken")')).ended();

  expect(code).toBe(1);
  expect(JSON.parse(lines.at(-1)!)).toMatchObject({
    code: "controller-crashed",
    error: expect.stringContaining("Error: broken") as string,
  });
});
