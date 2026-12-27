import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";

/** Counted from 1, with both ends inside. `last` is infinite when the whole file counts. */
export type Lines = { readonly first: number; readonly last: number };

/**
 * The commit that the working tree is compared with: the common ancestor of `HEAD` and the base.
 * Nothing is fetched. Without one, nobody knows what changed, and it throws.
 */
export function ancestorOf(base: string, root: string): string {
  // A branch or a tag of this machine may also be called `origin/main`, and Git would prefer it.
  const commit = commitOf(`refs/remotes/${base}`, root) ?? commitOf(base, root);
  if (commit === null) throw new Error(`a base não existe neste repositório: ${base}`);
  const ancestor = ask(root, ["merge-base", "HEAD", commit]);
  if (ancestor === null) throw new Error(`não há história comum com a base: ${base}`);
  return ancestor.trim();
}

function commitOf(name: string, root: string): string | null {
  const options = ["--verify", "--quiet", "--end-of-options"];
  return ask(root, ["rev-parse", ...options, `${name}^{commit}`])?.trim() ?? null;
}

/**
 * The files that differ between the working tree and the ancestor: commits, edits without commit
 * and new files that Git does not ignore, by paths from `root`, which is the root of the repository.
 */
export function changedFiles(ancestor: string, root: string): readonly string[] {
  const tracked = git(root, ["diff", "--name-only", "--no-renames", "-z", ancestor, "--"]);
  const untracked = git(root, ["ls-files", "--others", "--exclude-standard", "-z"]);
  return namesIn(`${tracked}${untracked}`).toSorted();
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

/** The commits of `HEAD` after the ancestor, without the merges. */
export function commitsSince(ancestor: string, root: string) {
  const format = ["--no-commit-header", "--format=%h %s"];
  return git(root, ["rev-list", "--no-merges", ...format, `${ancestor}..HEAD`])
    .split("\n")
    .slice(0, -1)
    .map((line) => {
      const space = line.indexOf(" ");
      return { hash: line.slice(0, space), subject: line.slice(space + 1) };
    });
}

/** The versioned files that a `.gitignore` also ignores, by paths from `root`. */
export function ignoredFiles(root: string): readonly string[] {
  return namesIn(git(root, ["ls-files", "--cached", "--ignored", "--exclude-standard", "-z"]));
}

/** The mistakes on purpose, which are not code of the repository. Only `plantedFiles` has them. */
const plantedFolder = "test/architecture/violations";

/** Every file inside a folder of the working tree that Git does not ignore, by paths from it. */
export function repositoryFiles(folder: string): readonly string[] {
  return presentFiles(folder, [".", `:(exclude,top)${plantedFolder}`]);
}

/** By paths from the root of the repository. */
export function plantedFiles(root: string): readonly string[] {
  return presentFiles(root, [plantedFolder]);
}

function presentFiles(folder: string, paths: readonly string[]): readonly string[] {
  const options = ["--cached", "--others", "--exclude-standard", "-z", "--"];
  // A deleted file stays in the list until its removal is staged, and one in conflict comes many times.
  const files = new Set(namesIn(git(folder, ["ls-files", ...options, ...paths])));
  return [...files].filter((file) => existsSync(join(folder, file))).toSorted();
}

function namesIn(output: string): readonly string[] {
  return output.split("\0").filter((file) => file !== "");
}

function git(root: string, args: readonly string[]): string {
  const output = ask(root, args);
  if (output === null) throw new Error(`o comando git ${args.join(" ")} falhou`);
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
  throw new Error(`o comando git ${args.join(" ")} falhou: ${stderr}`);
}
