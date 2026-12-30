import { readdirSync, readFileSync, readlinkSync } from "node:fs";
import { realpath } from "node:fs/promises";
import { systemClock } from "@factory/shared/clock";

/** Kills the process if it is a `git` whose current folder is inside this one, and says whether it was. */
function killGitIn(folder: string, pid: string): boolean {
  try {
    const isGit = /^git(-|\n)/.test(readFileSync(`/proc/${pid}/comm`, "utf8"));
    if (!isGit || !`${readlinkSync(`/proc/${pid}/cwd`)}/`.startsWith(`${folder}/`)) return false;
    // Nothing waits between the look and the signal: the number could be of another program by then.
    process.kill(Number(pid), "SIGKILL");
    return true;
  } catch {
    // It ended meanwhile, or it is of another user.
    return false;
  }
}

/** Kills every `git` that works inside the folder, and waits until none is left. */
export async function endGitIn(folder: string): Promise<void> {
  const place = await realpath(folder);
  // Another look, because one of them may have started another. Who writes ends only when the disk answers: 30 s is for a slow one.
  for (let look = 0; look < 60; look += 1) {
    const processes = readdirSync("/proc").filter((name) => /^\d+$/.test(name));
    if (!processes.map((pid) => killGitIn(place, pid)).includes(true)) return;
    await systemClock.sleep(500);
  }
  throw new Error(`a git that works in ${place} does not end`);
}
