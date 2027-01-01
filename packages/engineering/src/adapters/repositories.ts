import { createHash, randomUUID } from "node:crypto";
import { existsSync, globSync, rmSync } from "node:fs";
import { glob, mkdir, mkdtempDisposable, open, rename, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { runGit } from "@factory/shared/command";
import type { GitHub } from "@factory/shared/github";
import type { Log } from "@factory/shared/log";
import type { LocalRepositories, NotBrought } from "../application/ports.ts";
import { agentEmail, emergencyTrailer, factoryEmail } from "../domain/inspection.ts";
import { unitRef } from "../domain/repository.ts";
import { type Command, createGit, minute, type Ran } from "./git.ts";
import { endGitIn } from "./leftovers.ts";

const copySeconds = 30 * minute;

/** The last tip that came. It is never deleted: without it, all that it has would come again. */
export const targetRef = (branch: string) =>
  `refs/targets/${createHash("sha256").update(branch).digest("hex").slice(0, 16)}`;

/** Where the repository of this number is. `directory`: of the module. */
export const folderIn = (directory: string, number: number) =>
  join(directory, "repositories", `${number}.git`);

/** On GitHub. */
export const addressOf = (name: string) => `https://github.com/${name}.git`;
/** Where the bundle of a delivery has the commit. */
export const deliveredRef = (commit: string) => `refs/factory/${commit}`;

const largestFile = 100 * 1024 * 1024;
/** Lists that grow with what the agent did. */
const largestList = 64 * 1024 * 1024;
/** Files and folders. */
const largestTree = 1_000_000;

/**
 * For what comes from a sandbox: a badly formed object is refused. With it, `git` also keeps everything in a pack. Out of one, a few small
 * changes of a large file would each take the room of the whole.
 */
const strict = {
  GIT_CONFIG_COUNT: "1",
  GIT_CONFIG_KEY_0: "transfer.fsckObjects",
  GIT_CONFIG_VALUE_0: "true",
};

const linesIn = (output: Buffer) => output.toString().split("\n").slice(0, -1);

const lineIn = (output: Buffer) => output.toString().trim();

/** The words of `git`, and the ones of the system. Without room for a reference, `git` only says that it did not write it. */
const isFull = (reason: string) =>
  /Out of diskspace|No space left on device|Disk quota exceeded|couldn't write/.test(reason);

const hasNoRoom = (error: unknown) =>
  error instanceof Error && "code" in error && /^(ENOSPC|EDQUOT)$/.test(String(error.code));

/** `directory`: of the module. */
export function createLocalRepositories(deps: {
  directory: string;
  github: Pick<GitHub, "git">;
  log: Log;
  runGit: typeof runGit;
}): LocalRepositories {
  const { directory, github, log } = deps;
  const repositories = join(directory, "repositories");
  const incoming = join(directory, "incoming");
  const folderOf = (number: number) => folderIn(directory, number);
  const run = createGit(deps);

  /** The token lives only in the environment of this command. */
  async function bring(
    cwd: string,
    { name, branch }: { name: string; branch: string },
    ref: string,
    command: Command,
  ): Promise<{ kind: "brought" } | NotBrought> {
    const access = await github.git();
    if (access.kind === "not-done") {
      if (access.reason === "limited") return { kind: "limited", retryAt: access.retryAt };
      log({ code: "github-access-failed", reason: access.detail });
      return { kind: "failed" };
    }
    const from = [addressOf(name), `+refs/heads/${branch}:${ref}`];
    const fetch = ["fetch", "--quiet", "--no-tags", "--no-write-fetch-head", ...from];
    const { kind } = await run(cwd, fetch, { ...command, env: access.env });
    return { kind: kind === "done" ? "brought" : "failed" };
  }

  /** How many commands bring objects to each folder. */
  const transfers = new Map<string, number>();

  /** One that fails leaves half a pack, and a few of them fill the disk. The last one to end deletes what they left. */
  async function transfer<T>(cwd: string, work: () => Promise<T>): Promise<T> {
    transfers.set(cwd, (transfers.get(cwd) ?? 0) + 1);
    try {
      return await work();
    } finally {
      const others = transfers.get(cwd)! - 1;
      transfers.set(cwd, others);
      // Nothing waits between the count and the end of this: a transfer that started meanwhile would lose its own half.
      if (others === 0)
        for (const path of globSync("objects/**/tmp_*", { cwd }))
          rmSync(join(cwd, path), { recursive: true, force: true });
    }
  }

  /**
   * A reference counts only after this. `git` writes the content to the disk, and not the names: a machine that falls right after could come back
   * without them.
   */
  async function syncNames(cwd: string, unit: string): Promise<void> {
    // `packed-refs` is in the first one, and may have all the references of the unit.
    const folders = [".", "objects/pack", "refs", "refs/units", `refs/units/${unit}`];
    for (const folder of folders.map((each) => join(cwd, each)).filter(existsSync)) {
      await using place = await open(folder);
      await place.sync();
    }
  }

  /** All of them, or none. */
  const updateRefs = (cwd: string, updates: readonly string[]) =>
    run(cwd, ["update-ref", "--stdin"], { input: updates.map((line) => `${line}\n`).join("") });

  /** Whether nothing can come to it, whatever GitHub answers. */
  const isDamaged = async (cwd: string) =>
    (await run(cwd, ["rev-list", "--quiet", "--max-count=1", "--all"])).kind === "refused";

  /** What ended without a file, or with one that is not good. */
  const notReceived = (ran: Exclude<Ran, { kind: "done" }>) => {
    if (ran.kind === "failed") return { kind: "failed" } as const;
    return { kind: ran.kind === "refused" && isFull(ran.reason) ? "full" : "damaged" } as const;
  };

  /** A few bytes can say a commit with millions of files. Who writes them, or only makes an index of them, fills the memory or the disk. */
  const listAll = (cwd: string, commit: string, command: Command = {}) =>
    // One line of two bytes for each, or a large repository with long names would be refused.
    run(cwd, ["ls-tree", "-r", "-t", "--format=.", commit], {
      ...command,
      maxOutputBytes: 2 * largestTree,
    });

  /** Checks the file in a repository apart, which sees the objects of the other, and only then brings the commits to it. */
  async function bringChecked(
    { number, unit, commits, signal }: Parameters<LocalRepositories["receive"]>[0],
    place: { readonly folder: string; readonly bundle: string },
  ): Promise<{ readonly kind: "kept" | "damaged" | "full" | "failed" }> {
    const cwd = folderOf(number);
    const apart = join(place.folder, "apart.git");
    await mkdir(apart);
    const command = { env: strict, signal };
    const created = await run(apart, ["init", "--quiet", "--bare"], command);
    if (created.kind !== "done") return notReceived(created);
    await writeFile(join(apart, "objects/info/alternates"), `${join(cwd, "objects")}\n`);
    const fetch = ["fetch", "--quiet", "--no-tags", "--no-write-fetch-head"];
    const refs = commits.map((each) => `${deliveredRef(each)}:${deliveredRef(each)}`);
    const checked = await run(apart, [...fetch, place.bundle, ...refs], command);
    if (checked.kind !== "done") return notReceived(checked);
    // Its room is for the copy that comes next.
    await rm(place.bundle);
    for (const commit of commits) {
      const listed = await listAll(apart, commit, command);
      if (listed.kind !== "done") return notReceived(listed);
      // The name of the reference comes from the sandbox, and so does what it points to.
      const tip = `${deliveredRef(commit)}^{commit}`;
      const read = await run(apart, ["rev-parse", "--verify", tip], command);
      if (read.kind !== "done" || lineIn(read.output) !== commit) return { kind: "damaged" };
    }
    const kept = commits.map((each) => `${deliveredRef(each)}:${unitRef({ unit, commit: each })}`);
    const brought = await transfer(cwd, () => run(cwd, [...fetch, apart, ...kept], command));
    if (brought.kind !== "done") return notReceived(brought);
    await syncNames(cwd, unit);
    return { kind: "kept" };
  }

  const has = (number: number) => existsSync(folderOf(number));

  return {
    has,

    async copy({ number, signal, ...from }) {
      // What a fall leaves there is not a repository yet, and `recover` deletes it.
      await using folder = await mkdtempDisposable(join(incoming, "copy-"));
      const created = await run(folder.path, ["init", "--quiet", "--bare"], { signal });
      if (created.kind !== "done") return { kind: "failed" };
      const command = { timeoutSeconds: copySeconds, signal };
      const brought = await bring(folder.path, from, targetRef(from.branch), command);
      if (brought.kind !== "brought") return brought;
      // The system refuses to put it over a folder that has something.
      await rename(folder.path, folderOf(number));
      await using place = await open(repositories);
      await place.sync();
      return { kind: "copied" };
    },

    async fetch({ number, unit, signal, ...from }) {
      const cwd = folderOf(number);
      const provisional = `refs/incoming/${randomUUID()}`;
      const brought = await transfer(cwd, () => bring(cwd, from, provisional, { signal }));
      if (brought.kind !== "brought") return (await isDamaged(cwd)) ? { kind: "damaged" } : brought;
      const read = await run(cwd, ["rev-parse", "--verify", provisional], { signal });
      if (read.kind !== "done") return { kind: "failed" };
      const commit = lineIn(read.output);
      const updated = await updateRefs(cwd, [
        ...(unit === null ? [] : [`update ${unitRef({ unit, commit })} ${commit}`]),
        `update ${targetRef(from.branch)} ${commit}`,
        `delete ${provisional}`,
      ]);
      return updated.kind === "done" ? { kind: "kept", commit } : { kind: "failed" };
    },

    async keep({ number, unit, commit }) {
      const { kind } = await updateRefs(folderOf(number), [
        `update ${unitRef({ unit, commit })} ${commit}`,
      ]);
      return { kind: kind === "done" ? "kept" : "failed" };
    },

    async check({ number, unit, commit, startCommit }) {
      const cwd = folderOf(number);
      const kept = await run(cwd, ["rev-parse", "--verify", unitRef({ unit, commit })]);
      if (kept.kind === "done" && lineIn(kept.output) !== commit) return { kind: "damaged" };
      const walked =
        kept.kind === "done"
          ? await run(cwd, ["rev-list", "--objects", "--quiet", commit, "--not", startCommit])
          : kept;
      if (walked.kind === "done") return { kind: "whole" };
      return { kind: walked.kind === "refused" ? "damaged" : "failed" };
    },

    async bundle({ number, unit, commit, others, signal }, use) {
      const cwd = folderOf(number);
      await using folder = await mkdtempDisposable(join(incoming, "bundle-"));
      const path = join(folder.path, "code.bundle");
      const refs = [commit, ...others].map((each) => unitRef({ unit, commit: each }));
      const env = { GIT_INDEX_FILE: join(folder.path, "index") };
      // What the checkout does before it writes. Here, nothing is written but the list of the files.
      const listed = await run(cwd, ["read-tree", commit], { env, signal });
      const command = { timeoutSeconds: copySeconds, signal };
      const made =
        listed.kind === "done"
          ? await transfer(cwd, () =>
              run(cwd, ["bundle", "create", "--quiet", path, ...refs], command),
            )
          : listed;
      if (made.kind === "done") return { kind: "used", answer: await use(path) };
      if (made.kind !== "refused") return { kind: "failed" };
      if (isFull(made.reason)) return { kind: "full" };
      return { kind: made.reason.startsWith("error: invalid path ") ? "path-refused" : "damaged" };
    },

    async keepWhole({ number, unit, commit, startCommit }) {
      const cwd = folderOf(number);
      const input = `${commit}\n`;
      const found = await run(cwd, ["cat-file", "--batch-check=%(objecttype)"], { input });
      if (found.kind !== "done") return { kind: "failed" };
      if (lineIn(found.output) !== "commit") return { kind: "missing" };
      const walk = ["rev-list", "--objects", "--quiet", commit, "--not", startCommit];
      const walked = await run(cwd, walk);
      if (walked.kind !== "done") return { kind: walked.kind === "refused" ? "missing" : "failed" };
      // It may have come behind another one, which was the only one that was looked at.
      const listed = await listAll(cwd, commit);
      if (listed.kind !== "done") return notReceived(listed);
      const kept = await updateRefs(cwd, [`update ${unitRef({ unit, commit })} ${commit}`]);
      if (kept.kind === "refused" && isFull(kept.reason)) return { kind: "full" };
      if (kept.kind !== "done") return { kind: "failed" };
      await syncNames(cwd, unit);
      return { kind: "kept" };
    },

    async receive(what, take) {
      try {
        await using folder = await mkdtempDisposable(join(incoming, "delivery-"));
        const bundle = join(folder.path, "delivery.bundle");
        const taken = await take(bundle);
        if (taken.kind !== "done") return taken as Exclude<typeof taken, { kind: "done" }>;
        return await bringChecked(what, { folder: folder.path, bundle });
      } catch (error) {
        if (!hasNoRoom(error)) throw error;
        log({ code: "delivery-not-received", error });
        return { kind: "full" };
      }
    },

    async includes({ number, tip, commit, canDeny, signal }) {
      const cwd = folderOf(number);
      const asked = { input: `${commit}\n`, signal };
      const found = await run(cwd, ["cat-file", "--batch-check=%(objecttype)"], asked);
      if (found.kind !== "done") return { kind: "failed" };
      if (lineIn(found.output) === "commit") {
        const no = 1;
        const compared = ["merge-base", "--is-ancestor", commit, tip];
        const ran = await run(cwd, compared, { signal, no });
        if (ran.kind === "done") return { kind: "yes" };
        return { kind: ran.kind === "refused" && ran.code === no ? "no" : "failed" };
      }
      if (!canDeny) return { kind: "failed" };
      // It never came, or it was damaged here. Only all the history of the tip, whole and without it, says which one.
      const listed = await run(cwd, ["rev-list", tip], { signal, maxOutputBytes: largestList });
      if (listed.kind !== "done") return { kind: "failed" };
      return { kind: listed.output.includes(commit) ? "failed" : "no" };
    },

    async commitsIn({ number, commit, without }) {
      const args = ["rev-list", "--boundary", commit, ...without.map((each) => `^${each}`)];
      const command = { maxOutputBytes: largestList };
      const listed = await run(folderOf(number), args, command);
      if (listed.kind !== "done") return { kind: "failed" };
      const lines = linesIn(listed.output);
      const commits = lines.filter((line) => !line.startsWith("-"));
      // Where they meet comes marked. With none of its own, the commit is itself one of the other.
      const isRelated = commits.length === 0 || commits.length < lines.length;
      return { kind: "read", commits, isRelated };
    },

    async faultsIn({ number, commit, without }) {
      const cwd = folderOf(number);
      const range = [commit, `^${without}`];
      const command = { maxOutputBytes: largestList };
      const byAuthor = await run(
        cwd,
        ["rev-list", `--author=<${factoryEmail}>`, ...range],
        command,
      );
      const byTrailer = await run(
        cwd,
        ["rev-list", `--grep=^${emergencyTrailer}`, ...range],
        command,
      );
      const objects = await run(cwd, ["rev-list", "--objects", ...range], command);
      if (byAuthor.kind !== "done" || byTrailer.kind !== "done" || objects.kind !== "done")
        return { kind: "failed" };
      // Only the size: the content is not read.
      const sizes = await run(
        cwd,
        ["cat-file", "--batch-check=%(objecttype) %(objectsize) %(rest)"],
        { ...command, input: objects.output },
      );
      if (sizes.kind !== "done") return { kind: "failed" };
      const files = linesIn(sizes.output).map((line) => /^blob (\d+) ([^\n]*)$/.exec(line));
      const largeFiles = files.flatMap((file) =>
        Number(file?.[1]) > largestFile ? file![2]! : [],
      );
      const emergencies = [...linesIn(byAuthor.output), ...linesIn(byTrailer.output)];
      return { kind: "read", emergencies: [...new Set(emergencies)], largeFiles };
    },

    async messagesIn({ number, commit, without }) {
      const args = ["log", "-z", "--format=%H%B", `--committer=<${agentEmail}>`];
      const command = { maxOutputBytes: largestList };
      const read = await run(folderOf(number), [...args, commit, `^${without}`], command);
      if (read.kind !== "done") return { kind: "failed" };
      const each = read.output.toString().split("\0").filter(Boolean);
      const messages = each.map((text) => ({ commit: text.slice(0, 40), message: text.slice(40) }));
      return { kind: "read", messages };
    },

    async workflowsIn({ number, commit, without }) {
      const compared = ["diff-tree", "-r", "-z", "--name-only", without, commit];
      const command = { maxOutputBytes: largestList };
      const args = [...compared, "--", ".github/workflows/"];
      const listed = await run(folderOf(number), args, command);
      if (listed.kind !== "done") return { kind: "failed" };
      return { kind: "read", paths: listed.output.toString().split("\0").slice(0, -1) };
    },

    async recover() {
      await endGitIn(directory);
      const left = ["*.git/**/*.lock", "*.git/objects/**/tmp_*"];
      for (const path of await Array.fromAsync(glob(left, { cwd: repositories })))
        await rm(join(repositories, path), { recursive: true, force: true });
      await rm(incoming, { recursive: true, force: true });
      for (const folder of [repositories, incoming])
        await mkdir(folder, { recursive: true, mode: 0o700 });
      for (const name of await Array.fromAsync(glob("*.git", { cwd: repositories }))) {
        const cwd = join(repositories, name);
        const listed = await run(cwd, [
          "for-each-ref",
          "--format=delete %(refname)",
          "refs/incoming/",
        ]);
        // A damaged repository holds only the units it has, and not the start.
        const deletions = listed.kind === "done" ? lineIn(listed.output) : "";
        if (deletions !== "") await updateRefs(cwd, [deletions]);
      }
    },
  };
}
