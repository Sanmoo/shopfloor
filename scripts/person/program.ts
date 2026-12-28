import { spawn, type SpawnOptionsWithoutStdio } from "node:child_process";
import { text } from "node:stream/consumers";

export interface Ran {
  readonly code: number | null;
  readonly stdout: string;
  readonly stderr: string;
}

/** Rejects only when the program cannot start. */
export async function run(
  file: string,
  args: readonly string[],
  { stdin = "", ...options }: SpawnOptionsWithoutStdio & { stdin?: string } = {},
): Promise<Ran> {
  // Out of the group of the terminal: Ctrl+C must not cut in the middle what it is changing.
  const child = spawn(file, args, { ...options, detached: true });
  const exit = new Promise<number | null>((resolve, reject) => {
    child.on("error", reject);
    child.on("close", resolve);
  });
  child.stdin.on("error", () => {
    // The program may leave without reading its input; the exit code tells what happened.
  });
  child.stdin.end(stdin);
  const [code, stdout, stderr] = await Promise.all([exit, text(child.stdout), text(child.stderr)]);
  return { code, stdout, stderr };
}
