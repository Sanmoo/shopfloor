import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";

export type Difference =
  | {
      readonly kind: "known";
      /** The commit that the working tree is compared with. */
      readonly ancestor: string;
      readonly files: readonly string[];
    }
  | { readonly kind: "unknown"; readonly reason: "base not found" | "no common history" };

/** Counted from 1, with both ends inside. `last` is infinite when the whole file counts. */
export type Lines = { readonly first: number; readonly last: number };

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
  const ancestor = ask(root, ["merge-base", "HEAD", commit.trim()])?.trim();
  if (ancestor === undefined) return { kind: "unknown", reason: "no common history" };
  const tracked = git(root, ["diff", "--name-only", "--no-renames", "-z", ancestor, "--"]);
  const untracked = git(root, ["ls-files", "--others", "--exclude-standard", "-z"]);
  const files = `${tracked}${untracked}`.split("\0").filter((file) => file !== "");
  return { kind: "known", ancestor, files: [...new Set(files)].toSorted() };
}

/** The lines of a changed file that the change added or altered. None when it only removed lines. */
export function changedLines(ancestor: string, root: string, file: string): readonly Lines[] {
  // Git does not compare a file that it does not track yet.
  const untracked = git(root, ["ls-files", "--others", "--", file]) !== "";
  if (untracked) return [{ first: 1, last: Infinity }];
  // The configuration of a person may change the form of the text.
  const form = ["--unified=0", "--inter-hunk-context=0", "--no-color", "--no-ext-diff"];
  const text = git(root, ["diff", "--no-renames", ...form, ancestor, "--", file]);
  return [...text.matchAll(/^@@ -\S+ \+(\d+)(?:,(\d+))? @@/gm)]
    .map(([, first, count = "1"]) => ({
      first: Number(first),
      last: Number(first) + Number(count) - 1,
    }))
    .filter(({ first, last }) => last >= first);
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
