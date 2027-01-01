import { execFileSync } from "node:child_process";
import { chmod, mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { runGit } from "@factory/shared/command";

/** `git` in a bare repository, without the configuration of the machine. */
export async function git(
  cwd: string,
  args: readonly string[],
  input: string | Uint8Array = "",
): Promise<string> {
  const outcome = await runGit({
    args: ["--git-dir=.", ...args],
    cwd,
    input,
    env: {},
    timeoutSeconds: 10,
    maxOutputBytes: 100_000,
  });
  if (outcome.kind !== "exited" || outcome.code !== 0) throw new Error(JSON.stringify(outcome));
  return Buffer.from(outcome.stdout).toString().trim();
}

/** Each reference, with its commit. */
export const refsOf = async (cwd: string) =>
  (await git(cwd, ["for-each-ref", "--format=%(refname) %(objectname)"])).split("\n");

/** The tip of each branch, by the name. At once, because who answers for GitHub does not wait. */
export function branchesOf(cwd: string): Record<string, string> {
  const format = "--format=%(refname:lstrip=2) %(objectname)";
  const env = { PATH: process.env["PATH"], HOME: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" };
  const listed = execFileSync("git", ["--git-dir=.", "for-each-ref", format, "refs/heads"], {
    cwd,
    env,
    encoding: "utf8",
  });
  const lines = listed.split("\n").filter((line) => line !== "");
  return Object.fromEntries(lines.map((line) => line.split(" ") as [string, string]));
}

/** What a commit has in a path. `submodule`: its commit. */
export type InGit =
  | string
  | { readonly executable: string }
  | { readonly link: string }
  | { readonly submodule: string };

const data = (text: string) => `data ${Buffer.byteLength(text)}\n${text}\n`;

function modified([path, file]: [string, InGit]): string {
  // Between quotes, `fast-import` reads the same escapes that JSON writes.
  const place = JSON.stringify(path);
  if (typeof file === "string") return `M 100644 inline ${place}\n${data(file)}`;
  if ("submodule" in file) return `M 160000 ${file.submodule} ${place}\n`;
  if ("link" in file) return `M 120000 inline ${place}\n${data(file.link)}`;
  return `M 100755 inline ${place}\n${data(file.executable)}`;
}

/** One more commit in the branch, which may not exist yet, with only these files. Answers it. */
export async function commitOnly(
  cwd: string,
  ref: string,
  files: Readonly<Record<string, InGit>>,
): Promise<string> {
  return await commit(cwd, ref, "x", ["deleteall\n", ...Object.entries(files).map(modified)]);
}

/** One more commit in the branch, which may not exist yet, with another content in one file. Answers it. */
export async function commitTo(
  cwd: string,
  ref: string,
  content: string,
  path = "code.txt",
): Promise<string> {
  return await commit(cwd, ref, content, [modified([path, content])]);
}

const team = ["-c", "user.name=Team", "-c", "user.email=team@example.invalid"];
/** The three ways that GitHub has to bring a branch to another one. Answers the commit that it says that brought it: the last one. */
export async function mergeTo(
  cwd: string,
  into: string,
  head: string,
  way: "merge" | "squash" | "rebase",
): Promise<string> {
  /** What `from` changed since `base`, over `onto`. */
  async function bring(from: string, base: string, onto: string, parents: readonly string[]) {
    const merged = ["merge-tree", "--write-tree", `--merge-base=${base}`, onto, from];
    const tree = await git(cwd, merged);
    const args = ["commit-tree", tree, "-m", way, ...parents.flatMap((each) => ["-p", each])];
    return await git(cwd, [...team, ...args]);
  }
  let tip = await git(cwd, ["rev-parse", into]);
  const start = await git(cwd, ["merge-base", into, head]);
  if (way === "rebase") {
    const own = await git(cwd, ["rev-list", "--reverse", `${start}..${head}`]);
    for (const each of own.split("\n")) tip = await bring(each, `${each}^`, tip, [tip]);
  } else {
    const last = await git(cwd, ["rev-parse", head]);
    tip = await bring(head, start, tip, way === "merge" ? [tip, last] : [tip]);
  }
  await git(cwd, ["update-ref", into, tip]);
  return tip;
}

async function commit(cwd: string, ref: string, message: string, changes: readonly string[]) {
  const [tip] = (await git(cwd, ["for-each-ref", "--format=%(objectname)", ref])).split("\n");
  const lines = [
    `commit ${ref}\nmark :1\ncommitter Team <team@example.invalid> 0 +0000\n${data(message)}`,
    ...(tip ? [`from ${tip}\n`] : []),
    ...changes,
    "get-mark :1\n",
  ];
  return await git(cwd, ["fast-import", "--quiet"], lines.join(""));
}

/** The hook of this name, which runs in the repository when something arrives. */
export async function onArrival(cwd: string, name: string, script: string): Promise<void> {
  const file = join(cwd, "hooks", name);
  await mkdir(join(cwd, "hooks"), { recursive: true });
  await writeFile(file, `#!/bin/sh\n${script}\n`);
  await chmod(file, 0o700);
}
