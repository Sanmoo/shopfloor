import { spawn } from "node:child_process";
import { once } from "node:events";

/**
 * Runs a command, whose output is the one of this process, and gives its exit code. Beyond the
 * limit, or when this process is interrupted, everything that it started ends too.
 */
export async function runWithin(
  seconds: number,
  command: string,
  args: readonly string[],
  { cwd, env }: { readonly cwd: string; readonly env: NodeJS.ProcessEnv },
): Promise<number> {
  const child = spawn("timeout", ["--kill-after=5", `${seconds}`, command, ...args], {
    cwd,
    env,
    stdio: ["ignore", "inherit", "inherit"],
  });
  let interrupted = false;
  // It leaves the group of the terminal, so the signals of a person do not get there by themselves.
  for (const name of ["SIGINT", "SIGTERM", "SIGHUP"] as const) {
    process.on(name, () => {
      interrupted = true;
      child.kill(name);
    });
  }
  const [exitCode]: (number | null)[] = await once(child, "exit");
  // The two codes of `timeout`: it ended when asked, or had to be killed.
  if (exitCode === 124 || exitCode === 137) {
    console.log(`incompleta: a execução passou do limite de ${seconds} s e parou`);
  }
  // Turborepo exits with zero when it is interrupted.
  return interrupted ? 1 : (exitCode ?? 1);
}
