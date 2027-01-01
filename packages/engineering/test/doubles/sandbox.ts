import type { TestCommand, TestResult } from "@factory/resources/api-test/sandbox-operation";
import { runCommand } from "@factory/shared/command";

/** Runs a program of the Factory with `sh`, in the folder that plays the sandbox. `image`: the environment that its image has. */
export const runHere =
  (image: Record<string, string> = {}) =>
  async (command: TestCommand): Promise<TestResult> => {
    const [file, ...args] = command.argv.map((arg) =>
      arg.startsWith("/workspace/") ? command.local(arg) : arg,
    );
    const outcome = await runCommand({
      file: file!,
      args,
      cwd: command.local(command.cwd),
      env: { HOME: command.local("/workspace/home"), ...image },
      timeoutSeconds: command.seconds,
      maxOutputBytes: 1_000_000,
      signal: command.signal,
    });
    if (outcome.kind === "timed-out") return { timedOut: true };
    if (outcome.kind !== "exited") throw new Error(JSON.stringify(outcome));
    return { exitCode: outcome.code, stdout: outcome.stdout, stderr: outcome.stderr };
  };
