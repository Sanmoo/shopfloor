import {
  type FileHandle,
  mkdir,
  open,
  readdir,
  readFile,
  readlink,
  writeFile,
} from "node:fs/promises";
import { join, relative } from "node:path";
import { type Outcome, runGit } from "@factory/shared/command";
import { expect, test, type TestContext, vi } from "vitest";
import { createLocalRepositories } from "../../src/adapters/repositories.ts";
import { programOf } from "../e2e/engineering.ts";
import { temporaryFolder } from "../folder.ts";
import { commitOnly, commitTo, git, refsOf } from "../git.ts";

// What is proved here is what `git` itself does with what a sandbox sends.

const unit = "9f3a1c2e-1";
const identity = ["-c", "user.name=x", "-c", "user.email=x@example.invalid"];

/** The repository 777 has `start`. In `sandbox`, the agent made `tip` from it. */
async function begin(t: TestContext) {
  const directory = await temporaryFolder(t);
  const logged: Record<string, unknown>[] = [];
  const broken: {
    program: string;
    times: number;
    outcome: Outcome | null;
    rewrite: ((output: string) => string) | null;
  } = {
    program: "",
    times: 0,
    outcome: null,
    rewrite: null,
  };
  const repositories = createLocalRepositories({
    directory,
    github: { git: async () => ({ kind: "ready", env: {} }) },
    log: (entry) => void logged.push(entry),
    runGit: async (command) => {
      if (broken.rewrite && programOf(command) === "cat-file") {
        const ran = await runGit(command);
        if (ran.kind !== "exited") return ran;
        const output = broken.rewrite(Buffer.from(ran.stdout).toString());
        return { ...ran, stdout: Buffer.from(output) };
      }
      if (programOf(command) !== broken.program || broken.outcome === null)
        return await runGit(command);
      broken.times -= 1;
      return broken.times === 0 ? broken.outcome : await runGit(command);
    },
  });
  await repositories.recover();
  const [folder, sandbox] = [join(directory, "repositories/777.git"), join(directory, "sandbox")];
  for (const each of [folder, sandbox]) {
    await mkdir(each);
    await git(each, ["init", "--quiet", "--bare"]);
  }
  const start = await commitTo(folder, "refs/targets/main", "c1");
  await git(sandbox, ["fetch", "--quiet", folder, "refs/targets/main:refs/heads/main"]);
  const tip = await commitTo(sandbox, "refs/heads/main", "c2");
  const what = {
    number: 777,
    unit,
    commits: [tip],
    startCommit: start,
    signal: new AbortController().signal,
  };
  /** The bundle that the program of the sandbox makes. */
  const send = async (into: string, commit: string, target = commit, known = [`^${start}`]) => {
    await git(sandbox, ["update-ref", `refs/factory/${commit}`, target]);
    await git(sandbox, ["bundle", "create", "--quiet", into, `refs/factory/${commit}`, ...known]);
    return { kind: "done" } as const;
  };
  return {
    directory,
    folder,
    sandbox,
    logged,
    broken,
    repositories,
    start,
    tip,
    what,
    send,
    receive: (commit = tip, take = (into: string) => send(into, commit)) =>
      repositories.receive({ ...what, commits: [commit] }, take),
    left: async () => ({
      refs: await refsOf(folder),
      objects: await git(folder, ["count-objects", "--verbose"]),
      incoming: await readdir(join(directory, "incoming")),
    }),
  };
}

test("the commits come, whole, each one with a reference, and nothing else stays", async (t) => {
  const { repositories, folder, sandbox, what, tip, receive, left, send, start } = await begin(t);
  const keep = (commit: string) => repositories.keepWhole({ ...what, commit });
  expect(await keep(tip)).toEqual({ kind: "missing" });
  const aside = await commitTo(sandbox, "refs/heads/aside", "x1");
  expect(await receive()).toEqual({ kind: "kept" });
  expect(await receive(aside, (into) => send(into, aside, aside, []))).toEqual({ kind: "kept" });

  const { refs, objects, incoming } = await left();
  const kept = [tip, aside].map((each) => `refs/units/${unit}/${each} ${each}`);
  expect(refs.toSorted()).toEqual([`refs/targets/main ${start}`, ...kept].toSorted());
  expect(incoming).toEqual([]);
  // All of them, and none by itself.
  expect(objects).toContain("in-pack: 6");
  for (const commit of [tip, aside, start]) expect(await keep(commit)).toEqual({ kind: "kept" });
  await git(folder, ["fsck", "--strict"]);
});

test("a commit is only kept when the names of its files are in the disk too", async (t) => {
  const { repositories, folder, what, tip, receive } = await begin(t);
  // No test can take the power from the machine: this one sees what goes to the disk, and when.
  const synced: string[] = [];
  await using some = await open(folder);
  const files = Object.getPrototypeOf(some) as { sync: (this: FileHandle) => Promise<void> };
  const sync = Reflect.get(files, "sync") as (this: FileHandle) => Promise<void>;
  const spy = vi.spyOn(files, "sync").mockImplementation(async function (this: FileHandle) {
    const place = await readlink(`/proc/self/fd/${this.fd}`);
    const names = await readdir(place);
    synced.push(...names.map((name) => join(relative(folder, place), name)));
    await sync.call(this);
  });
  t.onTestFinished(() => spy.mockRestore());

  const reference = ["refs/units", `refs/units/${unit}`, `refs/units/${unit}/${tip}`];
  await receive();
  expect(synced).toEqual(expect.arrayContaining(reference));
  expect(synced.filter((name) => name.endsWith(".pack"))).toHaveLength(1);
  synced.length = 0;
  await repositories.keepWhole({ ...what, commit: tip });
  expect(synced).toEqual(expect.arrayContaining(reference));
});

test("a commit that is there without a file of it comes again", async (t) => {
  const { repositories, sandbox, folder, tip, what, receive } = await begin(t);
  const commit = await git(sandbox, ["cat-file", "commit", tip]);
  const write = ["hash-object", "-t", "commit", "-w", "--stdin"];
  expect(await git(folder, write, commit)).toBe(tip);
  const keep = () => repositories.keepWhole({ ...what, commit: tip });
  expect(await keep()).toEqual({ kind: "missing" });
  expect(await receive()).toEqual({ kind: "kept" });
  expect(await keep()).toEqual({ kind: "kept" });
});

type Place = Awaited<ReturnType<typeof begin>>;
/** A commit whose tree has a file with this name. */
async function named({ sandbox }: Place, name: string) {
  const blob = await git(sandbox, ["hash-object", "-w", "--stdin"], "x");
  const entry = Buffer.concat([Buffer.from(`100644 ${name}\0`), Buffer.from(blob, "hex")]);
  const write = ["hash-object", "-w", "-t", "tree", "--literally", "--stdin"];
  const tree = await git(sandbox, write, entry);
  return await git(sandbox, [...identity, "commit-tree", "-p", "main", "-m", "x", tree]);
}
test.for<{ what: string; make: (place: Place) => Promise<readonly [string, string?]> }>([
  { what: "points to another commit", make: async ({ tip, start }) => [start, tip] },
  {
    what: "says that a tag is a commit",
    make: async ({ sandbox }) => {
      await git(sandbox, [...identity, "tag", "-m", "x", "v1", "main"]);
      return [await git(sandbox, ["rev-parse", "v1"])];
    },
  },
  { what: "has a file named `.git`", make: async (place) => [await named(place, ".git")] },
  { what: "has a file named `..`", make: async (place) => [await named(place, "..")] },
  { what: "has a file named `git~1`", make: async (place) => [await named(place, "git~1")] },
  {
    what: "has a commit without an author",
    async make({ sandbox, tip }) {
      const text = await git(sandbox, ["cat-file", "commit", tip]);
      const write = ["hash-object", "-t", "commit", "-w", "--literally", "--stdin"];
      return [await git(sandbox, write, text.replace(/^author .*\n/m, ""))];
    },
  },
])("a delivery that $what is refused, and leaves nothing", async ({ make }, t) => {
  const place = await begin(t);
  const [commit, target] = await make(place);
  const before = await place.left();
  const answer = await place.receive(commit, (into) => place.send(into, commit, target, []));
  expect(answer).toEqual({ kind: "damaged" });
  expect(await place.left()).toEqual(before);
});

test("a file cut in the middle, or without all that the commit needs, is refused, and leaves nothing", async (t) => {
  const { sandbox, tip, receive, left, send, logged } = await begin(t);
  const before = await left();
  expect(
    await receive(tip, async (into) => {
      await writeFile(into, "# v2 git bundle\n");
      return { kind: "done" };
    }),
  ).toEqual({ kind: "damaged" });
  const next = await commitTo(sandbox, "refs/heads/main", "c3");
  // It says that the Installation has `c2`, which never came.
  expect(await receive(next, (into) => send(into, next, next, [`^${tip}`]))).toEqual({
    kind: "damaged",
  });
  // The commit alone, without its files.
  await git(sandbox, ["pack-objects", "--quiet", join(sandbox, "alone")], `${tip}\n`);
  const answer = await receive(tip, async (into) => {
    const [name] = (await readdir(sandbox)).filter((each) => /^alone.*\.pack$/.test(each));
    const header = `# v2 git bundle\n${tip} refs/factory/${tip}\n\n`;
    await writeFile(
      into,
      Buffer.concat([Buffer.from(header), await readFile(join(sandbox, name!))]),
    );
    return { kind: "done" };
  });
  expect(answer).toEqual({ kind: "damaged" });
  expect(await left()).toEqual(before);
  expect(new Set(logged.map(({ command }) => command))).toEqual(new Set(["fetch"]));
});

const said = (stderr: string): Outcome => ({
  kind: "exited",
  code: 128,
  stdout: Buffer.alloc(0),
  stderr,
});
const late: Outcome = { kind: "timed-out" };
test.for<{ program: string; times?: number }>([
  { program: "init" },
  { program: "fetch" },
  { program: "ls-tree" },
  { program: "fetch", times: 2 },
])("when `git $program` does not work, it says why", async ({ program, times = 1 }, t) => {
  const { broken, receive, left } = await begin(t);
  const before = await left();
  for (const [outcome, kind] of [
    [said("fatal: broken"), "damaged"],
    [said("fatal: write error: No space left on device"), "full"],
    [late, "failed"],
  ] as const) {
    Object.assign(broken, { program, times, outcome });
    expect(await receive()).toEqual({ kind });
    expect(await left()).toEqual(before);
  }
  broken.outcome = null;
  expect(await receive()).toEqual({ kind: "kept" });
});

test("what did not arrive says why, and a disk without room is of this machine", async (t) => {
  const { tip, receive, left, logged } = await begin(t);
  const before = await left();
  expect(await receive(tip, async () => ({ kind: "silent" }) as never)).toEqual({ kind: "silent" });
  const fail = (code: string) => async () => {
    throw Object.assign(new Error("write"), { code });
  };
  expect(await receive(tip, fail("ENOSPC"))).toEqual({ kind: "full" });
  expect(await receive(tip, fail("EDQUOT"))).toEqual({ kind: "full" });
  expect(logged.map(({ code }) => code)).toEqual([
    "delivery-not-received",
    "delivery-not-received",
  ]);
  await expect(receive(tip, fail("EIO"))).rejects.toThrow("write");
  expect(await left()).toEqual(before);
});

test("nobody knows what `git` did not say about the commits", async (t) => {
  const { broken, repositories, start, what, receive } = await begin(t);
  await receive();
  const commit = what.commits[0]!;
  const range = { number: 777, commit, without: start };
  const whenBroken = async <Answer>(
    program: string,
    times: number,
    outcome: Outcome,
    ask: () => Promise<Answer>,
  ) => {
    Object.assign(broken, { program, times, outcome });
    const answer = await ask();
    broken.outcome = null;
    return answer;
  };
  const failed = { kind: "failed" };
  const refused = said("fatal: broken");
  const keep = () => repositories.keepWhole({ ...what, commit });
  expect(await whenBroken("cat-file", 1, late, keep)).toEqual(failed);
  expect(await whenBroken("rev-list", 1, late, keep)).toEqual(failed);
  expect(await whenBroken("rev-list", 1, refused, keep)).toEqual({ kind: "missing" });
  expect(await whenBroken("ls-tree", 1, late, keep)).toEqual(failed);
  expect(await whenBroken("update-ref", 1, refused, keep)).toEqual(failed);
  expect(await whenBroken("update-ref", 1, late, keep)).toEqual(failed);
  const noRoom = said("fatal: cannot update ref 'refs/x': couldn't write 'refs/x.lock'\n");
  expect(await whenBroken("update-ref", 1, noRoom, keep)).toEqual({ kind: "full" });
  const read = () => repositories.commitsIn({ ...range, without: [start] });
  expect(await whenBroken("rev-list", 1, refused, read)).toEqual(failed);
  const faults = () => repositories.faultsIn(range);
  for (const times of [1, 2, 3])
    expect(await whenBroken("rev-list", times, refused, faults)).toEqual(failed);
  expect(await whenBroken("cat-file", 1, refused, faults)).toEqual(failed);
  expect(await faults()).toEqual({ kind: "read", emergencies: [], largeFiles: [] });
  const messages = () => repositories.messagesIn(range);
  expect(await whenBroken("log", 1, refused, messages)).toEqual(failed);
  const workflows = () => repositories.workflowsIn(range);
  expect(await whenBroken("diff-tree", 1, refused, workflows)).toEqual(failed);
});

test("a commit of the Factory is known by its author, or by a line of its message, and one of the agent by its committer", async (t) => {
  const { sandbox, start, repositories, receive, send } = await begin(t);
  const make = async (author: string, message: string) => {
    const made = ["-c", "user.name=Factory", "-c", `user.email=${author}`, "commit-tree"];
    const commit = await git(sandbox, [...made, "-p", "main", "-m", message, "main^{tree}"]);
    await git(sandbox, ["update-ref", "refs/heads/main", commit]);
    return commit;
  };
  const agent = "factory-builder@users.noreply.invalid";
  await make("factory@users.noreply.invalid.example", "about Factory-Emergency: x");
  const author = await make("factory@users.noreply.invalid", "another message");
  const trailer = await make(agent, "wip\n\nFactory-Emergency: 0");
  const tip = await make(agent, "x");
  expect(await receive(tip, (into) => send(into, tip))).toEqual({ kind: "kept" });
  const range = { number: 777, commit: tip, without: start };
  expect(await repositories.faultsIn(range)).toEqual({
    kind: "read",
    emergencies: [author, trailer],
    largeFiles: [],
  });
  const messagesSince = (without: string) => repositories.messagesIn({ ...range, without });
  const last = { commit: tip, message: "x\n" };
  const first = { commit: trailer, message: "wip\n\nFactory-Emergency: 0\n" };
  expect(await messagesSince(start)).toEqual({ kind: "read", messages: [last, first] });
  expect(await messagesSince(trailer)).toEqual({ kind: "read", messages: [last] });
});

test("the workflows that changed, came or went away, and nothing else", async (t) => {
  const { sandbox, repositories, receive } = await begin(t);
  const at = (files: Record<string, string>) => commitOnly(sandbox, "refs/heads/main", files);
  const [kept, changed, gone, born] = ["a", "b", "c", "é d"].map(
    (name) => `.github/workflows/${name}.yml`,
  ) as [string, string, string, string];
  const others = { ".github/dependabot.yml": "1", "workflows/x.yml": "1" };
  const one = await at({ ...others, [kept]: "1", [changed]: "1", [gone]: "1" });
  const other = await at({ [kept]: "1", [changed]: "2", [born]: "1" });
  await receive(other);
  const range = { number: 777, commit: other, without: one };
  const paths = [changed, gone, born];
  expect(await repositories.workflowsIn(range)).toEqual({ kind: "read", paths });
  const same = { ...range, without: other };
  expect(await repositories.workflowsIn(same)).toEqual({ kind: "read", paths: [] });
});

test("what is of the agent is what the start does not have, if the two meet", async (t) => {
  const { sandbox, start, tip, repositories, receive, send } = await begin(t);
  const next = await commitTo(sandbox, "refs/heads/main", "c3");
  const alone = await commitTo(sandbox, "refs/heads/alone", "x1");
  await receive(next);
  await receive(alone, (into) => send(into, alone, alone, []));
  const read = (commit: string, ...without: readonly string[]) =>
    repositories.commitsIn({ number: 777, commit, without });
  expect(await read(next, start)).toEqual({ kind: "read", commits: [next, tip], isRelated: true });
  expect(await read(start, next)).toEqual({ kind: "read", commits: [], isRelated: true });
  expect(await read(alone, start)).toEqual({ kind: "read", commits: [alone], isRelated: false });
  expect(await read(tip, start, next)).toEqual({ kind: "read", commits: [], isRelated: true });
});

test("a file over 100 MiB is found, also when another commit took it away", async (t) => {
  const { sandbox, start, repositories, receive, broken } = await begin(t);
  const length = 777;
  const large = { "a b.bin": "x".repeat(length), "c\r\u2028d.bin": "y".repeat(length) };
  await commitOnly(sandbox, "refs/heads/main", { ...large, "fits.bin": "x" });
  const tip = await commitTo(sandbox, "refs/heads/main", "small");
  expect(await receive(tip)).toEqual({ kind: "kept" });
  // Only the size of each one is made up: what is listed is what `git` lists.
  const limit = 100 * 1024 * 1024;
  broken.rewrite = (output) =>
    output
      .replaceAll(`blob ${length} `, `blob ${limit + 1} `)
      .replaceAll("blob 1 fits", `blob ${limit} fits`);
  const range = { number: 777, commit: tip, without: start };
  const faults = { kind: "read", emergencies: [], largeFiles: Object.keys(large) };
  expect(await repositories.faultsIn(range)).toEqual(faults);
});

/** Ten folders in each folder, all of them the same one, down to `last`: a few bytes, and ten million of it. */
async function bomb({ sandbox, start }: Place, last: string) {
  let entry = last;
  for (let level = 0; level < 7; level += 1) {
    const lines = Array.from({ length: 10 }, (_, name) => `${entry}\t${name}\n`).join("");
    entry = `040000 tree ${await git(sandbox, ["mktree"], lines)}`;
  }
  const tree = entry.split(" ")[2]!;
  return await git(sandbox, [...identity, "commit-tree", "-p", start, "-m", "x", tree]);
}
test.for<{ of: string; write: readonly string[]; as: string }>([
  { of: "files", write: ["hash-object", "-w", "--stdin"], as: "100644 blob" },
  { of: "empty folders", write: ["mktree"], as: "040000 tree" },
])(
  "a small commit with millions of $of is refused, and leaves nothing",
  async ({ write, as }, t) => {
    const place = await begin(t);
    const commit = await bomb(place, `${as} ${await git(place.sandbox, write, "")}`);
    const before = await place.left();
    const answer = await place.receive(commit, (into) => place.send(into, commit));
    expect(answer).toEqual({ kind: "damaged" });
    expect(await place.left()).toEqual(before);
  },
);

test("a repository with many files in long folders is not refused", async (t) => {
  const { sandbox, start, receive, send } = await begin(t);
  let entry = `100644 blob ${await git(sandbox, ["hash-object", "-w", "--stdin"], "")}`;
  // A hundred thousand files.
  for (const width of [100, 100, 10]) {
    const names = Array.from({ length: width }, (_, name) => String(name).padStart(250, "x"));
    const lines = names.map((name) => `${entry}\t${name}\n`).join("");
    entry = `040000 tree ${await git(sandbox, ["mktree"], lines)}`;
  }
  const make = ["commit-tree", "-p", start, "-m", "x", entry.split(" ")[2]!];
  const commit = await git(sandbox, [...identity, ...make]);
  expect(await receive(commit, (into) => send(into, commit))).toEqual({ kind: "kept" });
});

test("the same commit is refused when it came behind another", async (t) => {
  const place = await begin(t);
  const { sandbox, start, receive, send, repositories, what } = place;
  const commit = await bomb(
    place,
    `100644 blob ${await git(sandbox, ["hash-object", "-w", "--stdin"], "")}`,
  );
  const after = ["commit-tree", "-p", commit, "-m", "x", `${start}^{tree}`];
  const tip = await git(sandbox, [...identity, ...after]);
  expect(await receive(tip, (into) => send(into, tip))).toEqual({ kind: "kept" });
  expect(await repositories.keepWhole({ ...what, commit })).toEqual({ kind: "damaged" });
});
