import type { Holder, InstallationLock } from "../../src/application/ports.ts";

/** The lock of another process, until the test sets `isFree`. `file`: what the file says. `alive`: the processes that exist. */
export function lockInMemory(
  file: Holder | null,
  alive: readonly number[],
): InstallationLock & { file: Holder | null; isFree: boolean } {
  return {
    file,
    isFree: false,
    take() {
      return this.isFree ? { release() {} } : null;
    },
    read() {
      return this.file;
    },
    isAlive: (pid) => alive.includes(pid),
  };
}
