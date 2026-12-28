import { spawnSync } from "node:child_process";
import {
  closeSync,
  existsSync,
  ftruncateSync,
  mkdirSync,
  openSync,
  readFileSync,
  writeSync,
} from "node:fs";
import { join } from "node:path";
import type { Holder, InstallationLock } from "../application/ports.ts";

/** A lock of Linux over `run/controller.lock`. It ends with the process, however the process ends. */
export function installationLock(root: string): InstallationLock {
  const run = join(root, "run");
  const path = join(run, "controller.lock");
  return {
    take(holder) {
      mkdirSync(run, { recursive: true, mode: 0o700 });
      using opened = new DisposableStack();
      const file = opened.adopt(openSync(path, "a", 0o600), closeSync);
      // The lock belongs to the open file, and not to the program: it stays when `flock` ends.
      const { error, status, stderr } = spawnSync("flock", ["--exclusive", "--nonblock", "3"], {
        stdio: ["ignore", "ignore", "pipe", file],
        encoding: "utf8",
      });
      if (error) throw error;
      if (status === 1) return null;
      if (status !== 0) throw new Error(`flock ended with ${status}: ${stderr}`);

      // Inside the same file: another one in its place would have a lock of its own.
      ftruncateSync(file);
      writeSync(file, JSON.stringify({ holder, pid: process.pid } satisfies Holder));
      const held = opened.move();
      return { release: () => held.dispose() };
    },
    read() {
      const content = readFileSync(path, "utf8");
      try {
        return JSON.parse(content) as Holder;
      } catch {
        // Who has just taken the lock has not written yet.
        return null;
      }
    },
    isAlive: (pid) => existsSync(`/proc/${pid}`),
  };
}
