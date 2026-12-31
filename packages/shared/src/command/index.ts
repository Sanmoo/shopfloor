import { type ChildProcessWithoutNullStreams, spawn } from "node:child_process";
import { once } from "node:events";

export type Command = {
  file: string;
  /** Other users of the machine see them: a credential goes in `env`. */
  args: readonly string[];
  cwd: string;
  /** With `PATH`, all that the program sees. */
  env: Readonly<Record<string, string>>;
  timeoutSeconds: number;
  /** Of the two outputs together. */
  maxOutputBytes: number;
  input?: string | Uint8Array;
  signal?: AbortSignal;
};

export type Outcome =
  | { kind: "exited"; code: number; stdout: Uint8Array; stderr: string }
  | { kind: "killed"; signal: string }
  | { kind: "timed-out" }
  | { kind: "output-too-large" }
  | { kind: "aborted" }
  | { kind: "not-started"; reason: string };

function killGroup(leader: number): void {
  try {
    process.kill(-leader, "SIGKILL");
  } catch {
    // Nobody is left in the group.
  }
}

/** Without a shell. What the program started ends with it, unless it left the process group. */
export async function runCommand(command: Command): Promise<Outcome> {
  const { file, args, cwd, env, timeoutSeconds, maxOutputBytes, input, signal } = command;
  if (signal?.aborted) return { kind: "aborted" };

  // Only the code: the message may have a value of `env`.
  const notStarted = (error: NodeJS.ErrnoException): Outcome => ({
    kind: "not-started",
    reason: `${file}: ${error.code}`,
  });
  let child: ChildProcessWithoutNullStreams;
  try {
    // `detached` gives it a group of its own, and no terminal to ask anything.
    child = spawn(file, args, {
      cwd,
      env: { PATH: process.env["PATH"], ...env },
      detached: true,
    });
  } catch (error) {
    return notStarted(error as NodeJS.ErrnoException);
  }
  const { pid } = child;
  if (pid === undefined) {
    const [error] = await once(child, "error");
    return notStarted(error);
  }

  const { promise, resolve } = Promise.withResolvers<Outcome>();
  let stopped: Outcome | undefined;
  let hasEnded = false;
  const stop = (outcome: Outcome) => {
    stopped ??= outcome;
    // After the end, the system may give the same number to another program.
    if (!hasEnded) killGroup(pid);
    // A process that left the group may still hold them open.
    child.stdout.destroy();
    child.stderr.destroy();
  };

  const stdout: Buffer[] = [];
  const stderr: Buffer[] = [];
  let outputBytes = 0;
  const keepIn = (chunks: Buffer[]) => (chunk: Buffer) => {
    chunks.push(chunk);
    outputBytes += chunk.length;
    if (outputBytes > maxOutputBytes) stop({ kind: "output-too-large" });
  };
  child.stdout.on("data", keepIn(stdout));
  child.stderr.on("data", keepIn(stderr));

  const timer = setTimeout(() => stop({ kind: "timed-out" }), timeoutSeconds * 1000);
  const abort = () => stop({ kind: "aborted" });
  signal?.addEventListener("abort", abort);

  // Who stayed in the group may hold the outputs open, and `close` waits for them.
  child.once("exit", () => {
    hasEnded = true;
    killGroup(pid);
  });
  child.once("close", (code: number | null, killedBy: NodeJS.Signals) => {
    clearTimeout(timer);
    signal?.removeEventListener("abort", abort);
    if (stopped) resolve(stopped);
    else if (code === null) resolve({ kind: "killed", signal: killedBy });
    else {
      resolve({
        kind: "exited",
        code,
        stdout: Buffer.concat(stdout),
        stderr: Buffer.concat(stderr).toString(),
      });
    }
  });

  // A program may close it without reading everything.
  child.stdin.on("error", () => undefined);
  child.stdin.end(input);
  return await promise;
}

// As arguments, they win over what the caller gives in GIT_CONFIG_COUNT.
const gitSettings = [
  "core.hooksPath=/dev/null",
  "core.fsmonitor=false",
  "core.fsync=all",
  // Empty, it forgets the helpers that came before.
  "credential.helper=",
  "maintenance.auto=false",
  // Without it, `git init` copies the template of the machine, which may have a configuration.
  "init.templateDir=",
  // A transfer that stays 60 s below 1 byte per second ends.
  "http.lowSpeedLimit=1",
  "http.lowSpeedTime=60",
].flatMap((setting) => ["-c", setting]);

const gitEnvironment = {
  // Without it, the HTTP library would look for the `.netrc` of the user that runs the Factory.
  HOME: "/dev/null",
  GIT_CONFIG_NOSYSTEM: "1",
  GIT_ATTR_NOSYSTEM: "1",
  GIT_TERMINAL_PROMPT: "0",
  // The format of GitHub. A repository of another one cannot fetch from there.
  GIT_DEFAULT_HASH: "sha1",
};

/** Only on repositories that the Factory itself created. Nothing of the machine changes what it does. */
export async function runGit(command: Omit<Command, "file">): Promise<Outcome> {
  return await runCommand({
    ...command,
    file: "git",
    args: [...gitSettings, ...command.args],
    env: { ...command.env, ...gitEnvironment },
  });
}
