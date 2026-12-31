import { mkdir, readdir, readFile, readlink, rm, stat } from "node:fs/promises";
import { join } from "node:path";
import { type Outcome, runGit } from "@factory/shared/command";
import { describe, expect, test, type TestContext, vi } from "vitest";
import { createCommittedFiles } from "../../src/adapters/committed-files.ts";
import { programOf } from "../e2e/engineering.ts";
import { temporaryFolder } from "../folder.ts";
import { commitOnly, git, type InGit } from "../git.ts";

// What is proved here is what `git` itself does with what a repository brings.

const mebibyte = 1024 * 1024;

/** The repository 777, and an empty folder. */
async function repositoryFor(t: TestContext) {
  const directory = await temporaryFolder(t);
  const cwd = join(directory, "repositories", "777.git");
  const into = join(directory, "copy");
  await mkdir(cwd, { recursive: true });
  await mkdir(into);
  await git(cwd, ["init", "--quiet", "--bare"]);
  const run = vi.fn<typeof runGit>(runGit);
  const logged: Record<string, unknown>[] = [];
  const stopping = new AbortController();
  const files = createCommittedFiles({
    directory,
    log: (entry) => void logged.push(entry),
    runGit: run,
    stopping: stopping.signal,
  });
  return {
    directory,
    cwd,
    into,
    run,
    logged,
    stopping,
    commit: (content: Record<string, InGit>) => commitOnly(cwd, "refs/heads/main", content),
    readFolder: (commit: string) => files.readFolder({ number: 777, commit, folder: ".factory" }),
    writeAll: (commit: string) => files.writeAll({ number: 777, commit, into }),
    loseObject: async (name: string) => {
      const object = await git(cwd, ["rev-parse", name]);
      await rm(join(cwd, "objects", object.slice(0, 2), object.slice(2)));
    },
  };
}

const other = "1".repeat(40);
const text = (content: string) => Buffer.from(content);

describe("the files of a folder", () => {
  test("each one with its content, and a link and a submodule without any", async (t) => {
    const { commit, readFolder, run } = await repositoryFor(t);
    const made = await commit({
      ".factory/Dockerfile": "FROM debian:13\n",
      ".factory/setup/ação.sh": { executable: "ls" },
      ".factory/empty": "",
      ".factory/link": { link: "/etc/passwd" },
      ".factory/module": { submodule: other },
      ".factory-old/Dockerfile": "FROM debian:12\n",
      "src/.factory/Dockerfile": "FROM debian:11\n",
      ".gitattributes": "* text eol=crlf filter=evil working-tree-encoding=UTF-16\n",
    });

    expect(await readFolder(made)).toEqual({
      kind: "read",
      files: [
        { path: "Dockerfile", content: text("FROM debian:13\n"), executable: false },
        { path: "empty", content: text(""), executable: false },
        { path: "link", content: null, executable: false },
        { path: "module", content: null, executable: false },
        { path: "setup/ação.sh", content: text("ls"), executable: true },
      ],
    });
    expect(run).toHaveBeenCalledTimes(2);
  });

  test("a folder that is not there is missing, and one that is a link says so", async (t) => {
    const { commit, readFolder } = await repositoryFor(t);
    expect(await readFolder(await commit({ "code.txt": "x" }))).toEqual({ kind: "missing" });

    const link = await commit({ ".factory": { link: "/etc" } });
    const files = [{ path: ".factory", content: null, executable: false }];
    expect(await readFolder(link)).toEqual({ kind: "read", files });
  });

  test("1 MiB is read, and more than that only has a length", async (t) => {
    const { commit, readFolder, run } = await repositoryFor(t);
    const half = "x".repeat(mebibyte / 2);
    const whole = await commit({ ".factory/a": half, ".factory/b": half });
    const contentsOf = async (made: string) => {
      const read = await readFolder(made);
      return read.kind === "read" ? read.files.map(({ content }) => Buffer.from(content!)) : [];
    };
    // Only the answer: to show the difference between two of these takes minutes.
    const isWhole = (content: Buffer) => content.equals(text(half));
    expect((await contentsOf(whole)).map(isWhole)).toEqual([true, true]);

    run.mockClear();
    const large = await commit({
      ".factory/a": half,
      ".factory/b": `${half}xx`,
      ".factory/c": "x",
    });
    const lengths = (await contentsOf(large)).map(({ length }) => length);
    expect(lengths).toEqual([mebibyte / 2, mebibyte / 2 + 1, 0]);
    expect(run.mock.calls.map(([command]) => programOf(command))).toEqual(["ls-tree"]);
  });

  test("a folder that never ends is too large", async (t) => {
    const { cwd, commit, readFolder } = await repositoryFor(t);
    // Each level has the one below 100 times: a few objects, and 100 million files.
    let tree = await git(cwd, ["rev-parse", `${await commit({ file: "x" })}^{tree}`]);
    for (let level = 0; level < 4; level += 1) {
      const names = Array.from({ length: 100 }, (_, name) => `040000 tree ${tree}\t${name}`);
      tree = await git(cwd, ["mktree"], names.join("\n"));
    }
    const root = await git(cwd, ["mktree"], `040000 tree ${tree}\t.factory`);

    expect(await readFolder(root)).toEqual({ kind: "too-large" });
  });
});

describe("the whole commit", () => {
  test("it is written as it is in Git, and nothing that it says is obeyed", async (t) => {
    const { directory, cwd, into, commit, writeAll, logged, run } = await repositoryFor(t);
    const mark = join(directory, "ran");
    for (const [name, value] of [
      ["filter.evil.smudge", `touch '${mark}'`],
      ["filter.evil.process", `touch '${mark}'`],
      ["filter.evil.required", "true"],
      ["core.autocrlf", "true"],
      ["core.symlinks", "false"],
    ])
      await git(cwd, ["config", name!, value!]);
    const attributes = "* text eol=crlf ident filter=evil\nhidden export-ignore\nid export-subst\n";
    const made = await commit({
      ".gitattributes": attributes,
      ".gitmodules": '[submodule "module"]\n\tpath = module\n\turl = https://example.invalid/x\n',
      "run.sh": { executable: "ls\n" },
      hidden: "one\ntwo\n",
      id: "$Id$ $Format:%H$\n",
      image: { link: "/no/such/file" },
      "docs/up": { link: "../run.sh" },
      "docs/a b\n'\"": "x",
      "docs/empty": "",
      "large-1": "x".repeat(17 * mebibyte),
      "large-2": "x".repeat(17 * mebibyte),
      "libs/module": { submodule: other },
      lfs: "version https://git-lfs.github.com/spec/v1\noid sha256:0\nsize 1\n",
    });

    expect(await writeAll(made)).toEqual({ kind: "written" });

    const names = (await readdir(into, { recursive: true })).toSorted();
    expect(names).toEqual(
      [
        ".gitattributes",
        ".gitmodules",
        "docs",
        "docs/a b\n'\"",
        "docs/empty",
        "docs/up",
        "hidden",
        "id",
        "image",
        "large-1",
        "large-2",
        "lfs",
        "libs",
        "libs/module",
        "run.sh",
      ].toSorted(),
    );
    const read = (name: string) => readFile(join(into, name), "utf8");
    expect(await read(".gitattributes")).toBe(attributes);
    expect(await read("hidden")).toBe("one\ntwo\n");
    expect(await read("id")).toBe("$Id$ $Format:%H$\n");
    expect(await read("docs/empty")).toBe("");
    expect(await read("docs/a b\n'\"")).toBe("x");
    expect(await read("lfs")).toContain("size 1\n");
    expect((await stat(join(into, "large-2"))).size).toBe(17 * mebibyte);
    expect((await stat(join(into, "run.sh"))).mode & 0o100).toBe(0o100);
    expect((await stat(join(into, "hidden"))).mode & 0o111).toBe(0);
    expect(await readlink(join(into, "image"))).toBe("/no/such/file");
    expect(await readlink(join(into, "docs/up"))).toBe("../run.sh");
    expect((await stat(join(into, "libs/module"))).isDirectory()).toBe(true);
    expect((await readdir(directory)).toSorted()).toEqual(["copy", "repositories"]);
    expect(logged).toEqual([]);
    // A large repository does not fit in the memory at once.
    const reads = run.mock.calls.filter(([command]) => programOf(command) === "cat-file");
    const limits = reads.map(([{ maxOutputBytes }]) => maxOutputBytes);
    expect(Math.max(...limits)).toBeLessThan(33 * mebibyte + 1);
  });

  /** Entries that `git` itself does not write: the mode, the name in bytes, and the object. */
  type Raw = readonly [mode: string, name: Buffer, object: string];
  const treeOf = (cwd: string, entries: readonly Raw[]) => {
    const content = entries.flatMap(([mode, name, object]) => [
      Buffer.from(`${mode} `),
      name,
      Buffer.from([0]),
      Buffer.from(object, "hex"),
    ]);
    const args = ["hash-object", "-t", "tree", "-w", "--stdin", "--literally"];
    return git(cwd, args, Buffer.concat(content));
  };

  test("a name that is not UTF-8 stays as it is, and a file of an old Git has its permission", async (t) => {
    const { cwd, into, writeAll } = await repositoryFor(t);
    const blob = await git(cwd, ["hash-object", "-w", "--stdin"], "x");
    const name = Buffer.from([0x66, 0xe9]);
    const tree = await treeOf(cwd, [
      ["100664", name, blob],
      ["100744", Buffer.from("run"), blob],
    ]);

    expect(await writeAll(tree)).toEqual({ kind: "written" });

    expect(await readdir(into, { encoding: "buffer" })).toEqual([name, Buffer.from("run")]);
    expect((await stat(join(into, "run"))).mode & 0o100).toBe(0o100);
  });

  test.for<{
    what: string;
    entries: (blob: string, link: string, tree: string) => Raw[];
    error: string;
  }>([
    {
      what: "a name that goes up",
      entries: (_, link, tree) => [
        ["40000", Buffer.from(".."), tree],
        ["120000", Buffer.from("z"), link],
      ],
      error: 'has the path "../x"',
    },
    {
      what: "a name with a folder in it",
      entries: (blob) => [["100644", Buffer.from("a/../../x"), blob]],
      error: 'has the path "a/../../x"',
    },
    {
      what: "a name from the root",
      entries: (blob) => [["100644", Buffer.from("/x"), blob]],
      error: 'has the path "/x"',
    },
    {
      what: "a repository",
      entries: (_blob, _link, tree) => [["40000", Buffer.from(".GIT"), tree]],
      error: 'has the path ".GIT/x"',
    },
    {
      what: "a link in the place of a folder",
      entries: (_, link, tree) => [
        ["120000", Buffer.from("a"), link],
        ["40000", Buffer.from("a"), tree],
      ],
      error: "EEXIST",
    },
    {
      what: "a link in the place of a file",
      entries: (blob, link) => [
        ["120000", Buffer.from("a"), link],
        ["100644", Buffer.from("a"), blob],
      ],
      error: "EEXIST",
    },
    {
      what: "the same file twice",
      entries: (blob) => [
        ["100644", Buffer.from("a"), blob],
        ["100644", Buffer.from("a"), blob],
      ],
      error: "EEXIST",
    },
  ])("nothing is written out of the folder: $what", async ({ entries, error }, t) => {
    const { directory, cwd, writeAll } = await repositoryFor(t);
    const blob = await git(cwd, ["hash-object", "-w", "--stdin"], "x");
    const link = await git(cwd, ["hash-object", "-w", "--stdin"], "..");
    const inside = await treeOf(cwd, [["100644", Buffer.from("x"), blob]]);
    const tree = await treeOf(cwd, entries(blob, link, inside));

    await expect(writeAll(tree)).rejects.toThrow(error);

    expect((await readdir(directory)).toSorted()).toEqual(["copy", "repositories"]);
  });

  test("a commit with too many files says so", async (t) => {
    const { run, writeAll } = await repositoryFor(t);
    run.mockResolvedValue({ kind: "output-too-large" });
    await expect(writeAll(other)).rejects.toThrow("has too many files");
  });
});

describe("what does not end well", () => {
  test("an object that is missing is never the content of another one", async (t) => {
    const { commit, readFolder, writeAll, loseObject, run } = await repositoryFor(t);
    const made = await commit({ ".factory/a": "one", ".factory/b": "two", ".factory/c": "three" });
    await loseObject(`${made}:.factory/b`);
    expect(await readFolder(made)).toEqual({ kind: "damaged" });
    expect(await writeAll(made)).toEqual({ kind: "damaged" });
    const limits = run.mock.calls.map(([{ maxOutputBytes }]) => maxOutputBytes);
    expect(limits.filter((limit) => !Number.isInteger(limit))).toEqual([]);

    await loseObject(`${made}:.factory`);
    expect(await readFolder(made)).toEqual({ kind: "damaged" });
    expect(await writeAll(made)).toEqual({ kind: "damaged" });
  });

  const refusal: Outcome = { kind: "exited", code: 128, stdout: Buffer.alloc(0), stderr: "" };
  test.for<{ program: string; outcome: Outcome; kind: string }>([
    { program: "ls-tree", outcome: { kind: "timed-out" }, kind: "failed" },
    { program: "cat-file", outcome: { kind: "timed-out" }, kind: "failed" },
    { program: "cat-file", outcome: refusal, kind: "damaged" },
  ])("`git $program` ends with $outcome.kind", async ({ program, outcome, kind }, t) => {
    const { commit, run, readFolder, writeAll } = await repositoryFor(t);
    const made = await commit({ ".factory/Dockerfile": "FROM debian:13\n" });
    run.mockImplementation(async (command) =>
      programOf(command) === program ? outcome : await runGit(command),
    );
    expect(await readFolder(made)).toEqual({ kind });
    expect(await writeAll(made)).toEqual({ kind });
  });

  test("a stop cuts it, and nobody is told of a failure", async (t) => {
    const { commit, readFolder, writeAll, stopping, logged, run } = await repositoryFor(t);
    const made = await commit({ ".factory/Dockerfile": "FROM debian:13\n" });
    stopping.abort();
    expect(await readFolder(made)).toEqual({ kind: "failed" });
    expect(await writeAll(made)).toEqual({ kind: "failed" });
    // The first program of each one is the last.
    expect(run).toHaveBeenCalledTimes(2);
    expect(logged).toEqual([]);
  });

  test("a stop also cuts the reading of the contents", async (t) => {
    const { commit, writeAll, stopping, run } = await repositoryFor(t);
    const made = await commit({ "code.txt": "a1" });
    run.mockImplementationOnce(async (command) => {
      const listed = await runGit(command);
      stopping.abort();
      return listed;
    });
    expect(await writeAll(made)).toEqual({ kind: "failed" });
  });
});
