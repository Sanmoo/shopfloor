import { randomUUID } from "node:crypto";
import { link, lstat, mkdir, open, rm, stat } from "node:fs/promises";
import { join } from "node:path";
import type { runGit } from "@factory/shared/command";
import type { Log } from "@factory/shared/log";
import type { CommitExports } from "../application/ports.ts";
import { createGit, minute, type Ran } from "./git.ts";
import { folderIn, targetRef } from "./repositories.ts";

/** What `git` says when it cannot write its output, which here is only the file, or when the folder of it is gone. After it comes the reason. */
const writeError = /(?:write error[:.]|(?:cannot|Unable to) create '.+':) (.+)$/;

/** Without a `code`, and without the error of the system: it is not the disk of the Factory that ended. */
const notRead = (number: number, ran: Exclude<Ran, { kind: "done" }>) =>
  new Error(
    `the repository ${number} cannot be read: ${ran.kind === "refused" ? ran.reason : ran.kind}`,
  );

/** `directory` and `stopping`: of the module. */
export function createCommitExports(deps: {
  directory: string;
  log: Log;
  runGit: typeof runGit;
  stopping: AbortSignal;
}): CommitExports {
  const { directory, stopping: signal } = deps;
  const run = createGit(deps);

  return {
    async isFolder(path) {
      try {
        return (await stat(path)).isDirectory();
      } catch (error) {
        const { code } = error as NodeJS.ErrnoException;
        // With any other failure, `write` says why.
        return code !== "ENOENT" && code !== "ENOTDIR";
      }
    },

    async list({ number, unit, base, startCommit, known }) {
      const read = async (without: readonly string[]) => {
        const excluded = without.map((each) => `--no-merged=${each}`);
        const args = ["for-each-ref", "--format=%(objectname)", ...excluded, `refs/units/${unit}/`];
        const ran = await run(folderIn(directory, number), args, { signal });
        if (ran.kind !== "done") throw notRead(number, ran);
        return ran.output.toString().split("\n").slice(0, -1);
      };
      return {
        commits: await read([startCommit]),
        others: await read([startCommit, targetRef(base), ...known]),
      };
    },

    async write({ number, unit, startCommit, names, into }) {
      const file = join(into, `${unit}.bundle`);
      const isTaken = await lstat(file).then(
        () => true,
        () => false,
      );
      if (isTaken) return { kind: "file-exists" };
      // A folder, because `git` writes first beside the path that it gets. With the unit, so that whoever finds it after a fall knows what it is.
      const provisional = join(into, `.${unit}.${randomUUID()}.tmp`);
      const bundle = join(provisional, "code.bundle");
      try {
        await mkdir(provisional, { mode: 0o700 });
        const args = ["bundle", "create", "--quiet", bundle, ...names, `^${startCommit}`];
        const command = { timeoutSeconds: 30 * minute, signal };
        const ran = await run(folderIn(directory, number), args, command);
        if (ran.kind !== "done") {
          const reason = ran.kind === "refused" && writeError.exec(ran.reason)?.[1];
          if (reason) return { kind: "not-written", reason };
          throw notRead(number, ran);
        }
        {
          await using whole = await open(bundle);
          // The code may have a credential.
          await whole.chmod(0o600);
          await whole.sync();
        }
        // Unlike a rename, it never takes the place of what is there.
        await link(bundle, file);
        return { kind: "written", file };
      } catch (error) {
        const { code, message } = error as NodeJS.ErrnoException;
        if (code === undefined) throw error;
        if (code === "EEXIST") return { kind: "file-exists" };
        // The disk is of who asked: thrown, a full one would look like the end of the storage of the Factory. What comes after the comma are the paths.
        return { kind: "not-written", reason: message.split(", ")[0]! };
      } finally {
        // The answer does not depend on it, and nobody reads what stays behind.
        await Promise.allSettled([rm(provisional, { recursive: true, force: true })]);
      }
    },
  };
}
