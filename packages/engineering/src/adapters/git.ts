import type { Outcome, runGit } from "@factory/shared/command";
import type { Log } from "@factory/shared/log";

export type Command = {
  readonly env?: Record<string, string>;
  readonly input?: string | Uint8Array;
  readonly timeoutSeconds?: number;
  readonly maxOutputBytes?: number;
  readonly signal?: AbortSignal;
  /** The code of a command that answers "no" with it, and did not fail. */
  readonly no?: number;
};
/** `refused`: `git` itself said no. `failed`: it did not get to say anything. */
export type Ran =
  | { readonly kind: "done"; readonly output: Buffer }
  /** `reason`: what it said first. */
  | { readonly kind: "refused"; readonly reason: string; readonly code: number }
  | { readonly kind: "too-large" | "failed" };

export const minute = 60;
const settings = [
  "core.filesRefLockTimeout=30000",
  "core.packedRefsTimeout=30000",
  "gc.auto=0",
].flatMap((setting) => ["-c", setting]);

function reasonOf(outcome: Exclude<Outcome, { kind: "aborted" }>): string {
  switch (outcome.kind) {
    case "exited": {
      const lines = outcome.stderr.trim().split("\n");
      // The first one is the cause. After it, `git` writes advice.
      return lines.find((line) => /^(fatal|error): /.test(line)) ?? `code ${outcome.code}`;
    }
    case "killed":
      return outcome.signal;
    case "not-started":
      return outcome.reason;
    case "timed-out":
    case "output-too-large":
      return outcome.kind;
  }
}

/** The command line of a `git` in a repository of the Installation, which is the folder `cwd`. */
export const commandIn = (
  cwd: string,
  args: readonly string[],
  command: Command,
): Parameters<typeof runGit>[0] => ({
  env: {},
  timeoutSeconds: 4 * minute,
  // Few commands write a list that grows with the repository.
  maxOutputBytes: 1024 * 1024,
  ...command,
  // Without the folder in the arguments, `git` would look around a damaged repository, and could write in one of the user.
  args: ["--git-dir=.", ...settings, ...args],
  cwd,
});

/** Runs `git` there, and says only how it ended. */
export function createGit(deps: { log: Log; runGit: typeof runGit }) {
  return async (cwd: string, args: readonly string[], command: Command = {}): Promise<Ran> => {
    const outcome = await deps.runGit(commandIn(cwd, args, command));
    if (outcome.kind === "exited" && outcome.code === 0)
      return { kind: "done", output: Buffer.from(outcome.stdout) };
    // The stop cut it: it did not fail.
    if (outcome.kind === "aborted") return { kind: "failed" };
    const reason = reasonOf(outcome);
    if (outcome.kind !== "exited" || outcome.code !== command.no)
      deps.log({ code: "git-failed", command: args[0], folder: cwd, reason });
    if (outcome.kind === "output-too-large") return { kind: "too-large" };
    return outcome.kind === "exited"
      ? { kind: "refused", reason, code: outcome.code }
      : { kind: "failed" };
  };
}
