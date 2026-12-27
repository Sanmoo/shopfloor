import { spawn } from "node:child_process";
import { text } from "node:stream/consumers";

export type Output = {
  /** Null when a signal killed the program. */
  readonly exitCode: number | null;
  readonly stdout: string;
  readonly stderr: string;
};

/** Rejects only when the program does not start. */
export async function runProgram(
  command: string,
  args: readonly string[],
  { cwd, env = process.env }: { readonly cwd: string; readonly env?: NodeJS.ProcessEnv },
): Promise<Output> {
  const child = spawn(command, args, { cwd, env, stdio: ["ignore", "pipe", "pipe"] });
  const ended = new Promise<number | null>((resolve, reject) => {
    child.on("close", resolve).on("error", reject);
  });
  const [exitCode, stdout, stderr] = await Promise.all([
    ended,
    text(child.stdout),
    text(child.stderr),
  ]);
  return { exitCode, stdout, stderr };
}
