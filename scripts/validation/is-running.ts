import { readFileSync } from "node:fs";

/** For the tests. A killed process stays as a zombie until its new parent collects it. */
export function isRunning(pid: string): boolean {
  try {
    return !/\) Z /.test(readFileSync(`/proc/${pid}/stat`, "utf8"));
  } catch (error) {
    // It vanished: before the file was opened, or between that and the reading.
    if (error instanceof Error && "code" in error && /^(ENOENT|ESRCH)$/.test(String(error.code))) {
      return false;
    }
    throw error;
  }
}
