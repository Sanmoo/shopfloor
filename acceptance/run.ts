import { spawn } from "node:child_process";
import { once } from "node:events";
import { text } from "node:stream/consumers";
import { environment } from "./machine.ts";
import { Failure, note } from "./report.ts";

export interface Ran {
  /** null: a signal ended it. */
  readonly code: number | null;
  readonly stdout: string;
  readonly stderr: string;
}

/** The arguments are visible to the whole machine, and go to the diary: never a credential. */
export async function run(file: string, args: readonly string[], cwd: string): Promise<Ran> {
  const child = spawn(file, args, { cwd, env: environment, stdio: ["ignore", "pipe", "pipe"] });
  const [[code], stdout, stderr] = await Promise.all([
    once(child, "close") as Promise<[number | null]>,
    text(child.stdout),
    text(child.stderr),
  ]);
  note(`$ ${[file, ...args].join(" ")}\n${stdout}${stderr}(código ${code})`);
  return { code, stdout, stderr };
}

/** Fails when the program does. `what` goes to the log of the job. */
export async function mustRun(
  what: string,
  file: string,
  args: readonly string[],
  cwd: string,
): Promise<string> {
  const { code, stdout } = await run(file, args, cwd);
  if (code !== 0) throw new Failure(`${what} falhou, com o código ${code}`);
  return stdout;
}
