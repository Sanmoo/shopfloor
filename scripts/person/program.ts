import { spawn, type SpawnOptionsWithoutStdio } from "node:child_process";
import { text } from "node:stream/consumers";

export interface Ran {
  readonly code: number | null;
  readonly stdout: string;
  readonly stderr: string;
}

/** Of each call to GitHub, by any of the programs. */
export const patience = 30_000;

/** Rejects only when the program cannot start. `timeout`, in milliseconds: then, it ends with all that it started. */
export async function run(
  file: string,
  args: readonly string[],
  { stdin = "", timeout, ...options }: SpawnOptionsWithoutStdio & { stdin?: string } = {},
): Promise<Ran> {
  // Out of the group of the terminal: Ctrl+C must not cut in the middle what it is changing.
  const child = spawn(file, args, { ...options, detached: true });
  let late = "";
  const stop = (): void => {
    // The number of one that already ended can be of another program.
    if (child.pid === undefined || child.exitCode !== null || child.signalCode !== null) return;
    late = "\no prazo acabou, sem resposta";
    // The group: the program with which `git` talks to GitHub would keep the pipes open.
    process.kill(-child.pid, "SIGKILL");
  };
  const limit = timeout === undefined ? undefined : setTimeout(stop, timeout);
  const exit = new Promise<number | null>((resolve, reject) => {
    child.on("error", reject);
    child.on("close", resolve);
  });
  child.stdin.on("error", () => {
    // The program may leave without reading its input; the exit code tells what happened.
  });
  child.stdin.end(stdin);
  try {
    const [code, stdout, said] = await Promise.all([exit, text(child.stdout), text(child.stderr)]);
    return { code, stdout, stderr: said + late };
  } finally {
    clearTimeout(limit);
  }
}
