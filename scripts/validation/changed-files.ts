import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";

export type Difference =
  | { readonly kind: "known"; readonly files: readonly string[] }
  | { readonly kind: "unknown"; readonly reason: "base not found" | "no common history" };

/**
 * The files that differ between the working tree and the common ancestor of `HEAD` and the base:
 * commits, edits without commit and new files that Git does not ignore, by paths from `root`,
 * which is the root of the repository. A renamed file comes with both paths.
 */
export function changedFiles(base: string, root: string): Difference {
  const commit = ask(root, [
    "rev-parse",
    "--verify",
    "--quiet",
    "--end-of-options",
    `${base}^{commit}`,
  ]);
  if (commit === null) return { kind: "unknown", reason: "base not found" };
  const ancestor = ask(root, ["merge-base", "HEAD", commit.trim()]);
  if (ancestor === null) return { kind: "unknown", reason: "no common history" };
  const tracked = git(root, ["diff", "--name-only", "--no-renames", "-z", ancestor.trim(), "--"]);
  const untracked = git(root, ["ls-files", "--others", "--exclude-standard", "-z"]);
  const files = `${tracked}${untracked}`.split("\0").filter((file) => file !== "");
  return { kind: "known", files: [...new Set(files)].toSorted() };
}

/** The commits of `HEAD` that the base does not have, without the merges. The base must exist. */
export function commitsSince(base: string, root: string) {
  const format = ["--no-commit-header", "--format=%h %s"];
  return git(root, ["rev-list", "--no-merges", ...format, "--end-of-options", `${base}..HEAD`])
    .split("\n")
    .slice(0, -1)
    .map((line) => {
      const space = line.indexOf(" ");
      return { hash: line.slice(0, space), subject: line.slice(space + 1) };
    });
}

/** Every file of the working tree that Git does not ignore, by paths from `root`. */
export function repositoryFiles(root: string): readonly string[] {
  const listed = git(root, ["ls-files", "--cached", "--others", "--exclude-standard", "-z"]);
  // A deleted file stays in the list until its removal is staged, and one in conflict comes many times.
  const files = new Set(listed.split("\0").filter((file) => file !== ""));
  return [...files].filter((file) => existsSync(join(root, file))).toSorted();
}

function git(root: string, args: readonly string[]): string {
  const output = ask(root, args);
  if (output === null) throw new Error(`git ${args.join(" ")} failed`);
  return output;
}

/** The output, or null when Git answers "no" with status 1. Any other failure throws. */
function ask(root: string, args: readonly string[]): string | null {
  const { error, status, stdout, stderr } = spawnSync("git", args, {
    cwd: root,
    encoding: "utf8",
    maxBuffer: Number.POSITIVE_INFINITY,
    // In a partial clone, Git would fetch a missing object by itself.
    env: { ...process.env, GIT_NO_LAZY_FETCH: "1" },
  });
  if (error) throw error;
  if (status === 0) return stdout;
  if (status === 1) return null;
  throw new Error(`git ${args.join(" ")} failed: ${stderr}`);
}
