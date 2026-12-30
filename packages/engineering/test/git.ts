import { runGit } from "@factory/shared/command";

/** `git` in a bare repository, without the configuration of the machine. */
export async function git(cwd: string, args: readonly string[], input = ""): Promise<string> {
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

/** One more commit in the branch, which may not exist yet, with a file `code.txt`. Answers it. */
export async function commitTo(cwd: string, ref: string, content: string): Promise<string> {
  const [tip] = (await git(cwd, ["for-each-ref", "--format=%(objectname)", ref])).split("\n");
  const data = (text: string) => `data ${Buffer.byteLength(text)}\n${text}\n`;
  const lines = [
    `commit ${ref}\nmark :1\ncommitter Team <team@example.invalid> 0 +0000\n${data(content)}`,
    ...(tip ? [`from ${tip}\n`] : []),
    `M 100644 inline code.txt\n${data(content)}`,
    "get-mark :1\n",
  ];
  return await git(cwd, ["fast-import", "--quiet"], lines.join(""));
}
