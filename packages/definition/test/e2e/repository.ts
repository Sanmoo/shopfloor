import { runGit } from "@factory/shared/command";
import type { ExampleFiles } from "../domain/example.ts";

const modes = { file: "100644", executable: "100755", link: "120000", submodule: "160000" };
const nothing = "0".repeat(40);

/** `git` in the bare repository of a test, without the configuration of the machine. */
export async function git(cwd: string, args: readonly string[], input = ""): Promise<string> {
  const outcome = await runGit({
    args,
    cwd,
    input,
    env: { GIT_COMMITTER_NAME: "Team", GIT_COMMITTER_EMAIL: "team@example.invalid" },
    timeoutSeconds: 10,
    maxOutputBytes: 100_000,
  });
  if (outcome.kind !== "exited" || outcome.code !== 0) throw new Error(JSON.stringify(outcome));
  return Buffer.from(outcome.stdout).toString().trim();
}

/** Writes a commit outside of any branch, and answers it. A submodule has a commit as its content. */
export async function commitFiles(repository: string, files: ExampleFiles): Promise<string> {
  const data = (content: string) => `data ${Buffer.byteLength(content)}\n${content}\n`;
  const changes = Object.entries(files).map(([path, { content, kind = "file" }]) =>
    kind === "submodule"
      ? `M ${modes[kind]} ${String(content)} ${path}\n`
      : `M ${modes[kind]} inline ${path}\n${data(String(content))}`,
  );
  const commit = `commit refs/new\nmark :1\ncommitter Team <team@example.invalid> 0 +0000\n${data("subject")}`;
  const end = `get-mark :1\nreset refs/new\nfrom ${nothing}\n\n`;
  return await git(repository, ["fast-import", "--quiet"], commit + changes.join("") + end);
}
