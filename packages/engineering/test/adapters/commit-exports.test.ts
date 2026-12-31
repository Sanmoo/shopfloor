import { mkdir, readdir, readFile, readlink, rm, stat, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { type Outcome, runGit } from "@factory/shared/command";
import { expect, test, type TestContext } from "vitest";
import { createCommitExports } from "../../src/adapters/commit-exports.ts";
import { targetRef } from "../../src/adapters/repositories.ts";
import { programOf } from "../e2e/engineering.ts";
import { temporaryFolder } from "../folder.ts";
import { commitTo, git } from "../git.ts";

const unit = "9f3a1c2e-1";

/** The repository 777 keeps one commit of the unit, and one of another. `during`: what happens when `git` ended to make the file. It may end in another way. */
async function exportsFor(
  t: TestContext,
  during: (into: string) => Promise<Outcome | void> = async () => {},
) {
  const directory = await temporaryFolder(t);
  const [cwd, into] = [join(directory, "repositories", "777.git"), join(directory, "ana")];
  await mkdir(cwd, { recursive: true });
  await mkdir(into);
  await git(cwd, ["init", "--quiet", "--bare"]);
  const startCommit = await commitTo(cwd, "refs/heads/x", "a1");
  const commit = await commitTo(cwd, "refs/heads/x", "c1");
  const name = `refs/units/${unit}/${commit}`;
  await git(cwd, ["update-ref", name, commit]);
  await git(cwd, ["update-ref", "refs/heads/y", startCommit]);
  const another = await commitTo(cwd, "refs/heads/y", "b1");
  await git(cwd, ["update-ref", `refs/units/0b1c2d3e-2/${another}`, another]);
  const stopping = new AbortController();
  const commitExports = createCommitExports({
    directory,
    log: () => {},
    async runGit(command) {
      const outcome = await runGit(command);
      return (programOf(command) === "bundle" && (await during(into))) || outcome;
    },
    stopping: stopping.signal,
  });
  const file = `${unit}.bundle`;
  const what = { number: 777, unit, startCommit, names: [name], into };
  return {
    commitExports,
    cwd,
    commit,
    name,
    startCommit,
    into,
    file,
    path: join(into, file),
    stop: () => stopping.abort(),
    write: () => commitExports.write(what),
  };
}

const refused = (stderr: string): Outcome => ({
  kind: "exited",
  code: 128,
  stdout: Buffer.alloc(0),
  stderr,
});

test("until it is whole the file has another name, and what a fall left does not matter", async (t) => {
  let seen: string[] = [];
  const modes: number[] = [];
  const place = await exportsFor(t, async (into) => {
    seen = await readdir(into);
    for (const name of seen) modes.push((await stat(join(into, name))).mode & 0o777);
  });
  await place.write();
  await rm(place.path);
  const [left] = seen as [string];
  await mkdir(join(place.into, left), { mode: 0o700 });

  expect(await place.write()).toEqual({ kind: "written", file: place.path });

  expect(seen).toHaveLength(2);
  for (const name of seen) expect(name).toMatch(/^\.9f3a1c2e-1\.[^.]+\.tmp$/);
  // Until the end, the file in it is not only of the owner.
  expect(new Set(modes)).toEqual(new Set([0o700]));
  expect((await readdir(place.into)).toSorted()).toEqual([left, place.file]);
  // Nothing of another unit goes, nor of the target.
  const heads = await git(place.cwd, ["bundle", "list-heads", place.path]);
  expect(heads).toBe(`${place.commit} ${place.name}`);
  // What the target has does not go again: the reader has to have it.
  expect(await readFile(place.path, "latin1")).toContain(`\n-${place.startCommit} `);
  // The code may have a credential.
  expect((await stat(place.path)).mode & 0o777).toBe(0o600);
});

test("a file that appears meanwhile stays, and a link is not followed", async (t) => {
  const place = await exportsFor(t, (into) => writeFile(join(into, `${unit}.bundle`), "of Ana"));
  expect(await place.write()).toEqual({ kind: "file-exists" });
  expect(await readFile(place.path, "utf8")).toBe("of Ana");
  expect(await readdir(place.into)).toEqual([place.file]);

  const other = await exportsFor(t);
  await symlink("nowhere", other.path);
  expect(await other.write()).toEqual({ kind: "file-exists" });
  expect(await readlink(other.path)).toBe("nowhere");
  expect(await readdir(other.into)).toEqual([other.file]);
});

test.for([
  {
    why: "the disk is full before the end",
    stderr: "fatal: sha1 file '<stdout>' write error. Out of diskspace\nerror: pack-objects died\n",
    reason: "Out of diskspace",
  },
  {
    why: "the disk is full at the beginning",
    stderr: "fatal: write error: No space left on device\n",
    reason: "No space left on device",
  },
  {
    why: "the folder is gone at the beginning",
    stderr:
      "fatal: Unable to create '/home/ana/.x.tmp/code.bundle.lock': No such file or directory\n",
    reason: "No such file or directory",
  },
  {
    why: "the folder is gone meanwhile",
    stderr: "fatal: cannot create '/home/ana/.x.tmp/code.bundle': No such file or directory\n",
    reason: "No such file or directory",
  },
])("nothing stays when $why", async ({ stderr, reason }, t) => {
  const { write, into } = await exportsFor(t, async () => refused(stderr));
  expect(await write()).toEqual({ kind: "not-written", reason });
  expect(await readdir(into)).toEqual([]);
});

test("what the target has behind it is not of the unit, also when it went on", async (t) => {
  const { commitExports, cwd, commit, startCommit } = await exportsFor(t);
  // The unit read the target again before it had a start.
  const newer = await commitTo(cwd, "refs/heads/main", "a2");
  await git(cwd, ["update-ref", targetRef("main"), newer]);
  for (const each of [startCommit, newer])
    await git(cwd, ["update-ref", `refs/units/${unit}/${each}`, each]);
  const from = { number: 777, unit, base: "main", startCommit };

  const { commits, others } = await commitExports.list({ ...from, known: [startCommit] });

  expect(commits).not.toContain(startCommit);
  expect(others).toEqual([commit]);
});

test("a repository that cannot be read, and a stop, are not answers", async (t) => {
  const place = await exportsFor(t, async () => refused("fatal: bad object\n"));
  await expect(place.write()).rejects.toThrow("the repository 777 cannot be read: fatal: bad");
  expect(await readdir(place.into)).toEqual([]);

  const { commitExports, startCommit, stop, write } = await exportsFor(t);
  stop();
  const from = { number: 777, unit, base: "main", startCommit, known: [] };
  await expect(commitExports.list(from)).rejects.toThrow("cannot be read: failed");
  await expect(write()).rejects.toThrow("cannot be read: failed");
});

test("where nobody can look, the writing says why", async (t) => {
  const { commitExports, into } = await exportsFor(t);
  await symlink("loop", join(into, "loop"));
  expect(await commitExports.isFolder(join(into, "loop"))).toBe(true);
});
