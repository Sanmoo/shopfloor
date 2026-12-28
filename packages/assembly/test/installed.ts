import { spawn } from "node:child_process";
import { once } from "node:events";
import { copyFile, mkdir, symlink, writeFile } from "node:fs/promises";
import { delimiter, dirname, join } from "node:path";
import { vi, type TestContext } from "vitest";
import { installationFor } from "./installation.ts";

const parts = join(import.meta.dirname, "../..");
export const programs = [dirname(process.execPath), process.env["PATH"]].join(delimiter);

/** An installed Release, where each line runs in a process of its own. Without `packages`, it breaks if it looks for any `.ts`. */
export async function installedFor(t: TestContext, { hasPackages = true } = {}) {
  const installation = await installationFor(t);
  const { root } = installation;
  const release = join(root, "releases", "0.1.0");
  await mkdir(release, { recursive: true });
  await copyFile(join(parts, "assembly/src/factory.mjs"), join(release, "factory.mjs"));
  await writeFile(join(release, "release.json"), '{ "version": "0.1.0" }');
  if (hasPackages) await symlink(parts, join(release, "packages"));
  await symlink("releases/0.1.0/factory.mjs", join(root, "factory"));

  /** `line`: as it is typed, without quotes. `before`: what runs in the process before the Factory. */
  const run = (line: string, { before = "", path = programs } = {}) => {
    const hook = `--import=data:text/javascript,${encodeURIComponent(before)}`;
    const child = spawn(join(root, "factory"), line.split(" ").slice(1), {
      env: { PATH: path, NODE_OPTIONS: hook },
      stdio: ["ignore", "pipe", "pipe"],
    });
    const said = { out: "", err: "" };
    child.stdout.setEncoding("utf8").on("data", (more: string) => (said.out += more));
    child.stderr.setEncoding("utf8").on("data", (more: string) => (said.err += more));
    // After the end of the process and of what it said.
    const closed = once(child, "close");
    t.onTestFinished(async () => {
      if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
      await closed;
    });
    return {
      pid: child.pid,
      send: (signal: "SIGTERM" | "SIGINT" | "SIGKILL" | "SIGSTOP") => child.kill(signal),
      stopReading: () => {
        child.stdout.destroy();
        child.stderr.destroy();
      },
      hasSaid: (part: string) =>
        vi.waitUntil(() => said.err.includes(part), { interval: 5, timeout: 9000 }),
      ended: async () => {
        const [code, signal] = (await closed) as [number | null, string | null];
        return { code, signal, ...said, lines: said.err.trimEnd().split("\n") };
      },
    };
  };
  return { ...installation, run };
}
