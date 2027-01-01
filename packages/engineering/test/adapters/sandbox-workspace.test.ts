import { randomBytes } from "node:crypto";
import { access, mkdir, readdir, rm, stat, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { SandboxOperation } from "@factory/resources/api/sandbox-operation";
import type { SandboxWorkspace } from "../../src/application/ports.ts";
import { assert, describe, expect, test, type TestContext, vi } from "vitest";
import { createSandboxWorkspace } from "../../src/adapters/sandbox-workspace.ts";
import {
  bundleProgram,
  checkProgram,
  emergencyProgram,
  fillProgram,
  readProgram,
  tipsProgram,
} from "../../src/adapters/sandbox-programs.ts";
import { runHere } from "../doubles/sandbox.ts";
import { temporaryFolder } from "../folder.ts";
import { commitTo, git } from "../git.ts";

const commit = "1".repeat(40);
const to = {
  sandbox: "S1",
  command: "k1",
  bundle: "/incoming/code.bundle",
  unit: "9f3a1c2e-1",
  branch: "factory/42-9f3a1c2e",
  base: "main",
  commit,
  startCommit: commit,
  loose: [],
};
type Operation = Pick<SandboxOperation, "run" | "putFile" | "takeFile" | "interrupt">;
const output = (stdout: string, stderr = "") => ({
  stdout: Buffer.from(stdout),
  stderr: Buffer.from(stderr),
  omittedStdout: 0,
  omittedStderr: 0,
});
const finished = (exitCode: number, stdout: string, stderr = "") =>
  ({ kind: "finished", exitCode, ...output(stdout, stderr) }) as const;
const neverRuns = async () => {
  throw new Error("nobody runs it");
};
const stateLines = [
  `head ${commit}`,
  "branch -",
  "cut yes",
  `- ${commit} ajusta o parser`,
  "at refs/heads/other/place",
  "stash yes",
  "operation no",
  "uncommitted 21",
  ...Array.from({ length: 20 }, (_, index) => `- ${index}.ts`),
  "untracked 0",
  "nested 1",
  "- web/",
  "end",
  "",
];
const written: Readonly<Record<string, string>> = {
  [fillProgram]: `${commit}\n`,
  [checkProgram]: "there\n",
  [readProgram]: stateLines.join("\n"),
  [bundleProgram]: "bundled\n",
  [tipsProgram]: `head ${commit}\nbranch -\ncut no\nend\n`,
  [emergencyProgram]: `${commit}\n`,
};
const works: Operation = {
  putFile: async () => ({ kind: "put" }),
  takeFile: async () => ({ kind: "taken", bytes: 9 }),
  interrupt: async () => ({ kind: "stopped" }),
  run: async ({ argv }) => finished(0, written[argv[2]!]!),
};

function workspaceOver(operation: Partial<Operation>) {
  const logged: Record<string, unknown>[] = [];
  const log = (entry: Record<string, unknown>) => void logged.push(entry);
  return {
    logged,
    workspace: createSandboxWorkspace({ sandboxOperation: { ...works, ...operation }, log }),
  };
}

const where = { sandbox: "S1", branch: to.branch, known: [commit], accepted: commit };
const delivery = {
  sandbox: "S1",
  commits: [commit, "2".repeat(40)],
  known: ["3".repeat(40)],
  into: "/incoming/delivery.bundle",
};
const acts: Record<
  "fill" | "check" | "read" | "tips" | "bundle" | "commit",
  (workspace: SandboxWorkspace) => Promise<unknown>
> = {
  read: (workspace) => workspace.read(where),
  tips: (workspace) => workspace.tips(where),
  bundle: (workspace) => workspace.take(delivery),
  commit: (workspace) => workspace.commitRest({ sandbox: "S1", base: commit, message: "x" }),
  fill: (workspace) => workspace.fill(to),
  check: (workspace) => workspace.check({ sandbox: "S1" }),
};
const reason = { code: "not-usable", text: "A Sandbox não aceita mais operações." } as const;
const ends: { end: string; run: Operation["run"]; logged: object }[] = [
  {
    end: "an error",
    run: async () => finished(128, "", `${"x".repeat(600)}\nfatal: broken\n`),
    logged: { answer: "finished", detail: `${"x".repeat(486)}\nfatal: broken` },
  },
  {
    end: "an error, after the line that it should write",
    run: async (request) => ({ ...(await works.run(request)), exitCode: 1 }) as never,
    logged: { answer: "finished", detail: "" },
  },
  {
    end: "an output that is not the one it writes",
    run: async () => finished(0, `there\n${commit}\n`),
    logged: { answer: "finished", detail: "" },
  },
  {
    end: "no output",
    run: async () => finished(0, ""),
    logged: { answer: "finished", detail: "" },
  },
  {
    end: "the deadline",
    run: async () => ({ kind: "timed-out", ...output(`${commit}\n`) }),
    logged: { answer: "timed-out", detail: "" },
  },
  {
    end: "an interruption",
    run: async () => ({ kind: "interrupted", ...output("") }),
    logged: { answer: "interrupted", detail: "" },
  },
  {
    end: "no `sh`",
    run: async () => ({ kind: "not-started", detail: "sh: not found" }),
    logged: { answer: "not-started", detail: "sh: not found" },
  },
  {
    end: "a lost answer",
    run: async () => ({ kind: "lost" }),
    logged: { answer: "lost", detail: undefined },
  },
  {
    end: "a refusal",
    run: async () => ({ kind: "refused", reason }),
    logged: { answer: "refused", detail: reason.text },
  },
  {
    end: "an answer without its form",
    run: async () => {
      throw new Error("the answer has 9 bytes");
    },
    logged: { error: expect.objectContaining({ message: "the answer has 9 bytes" }) },
  },
];
describe.for(["fill", "check", "read", "tips", "bundle"] as const)("%s", (act) => {
  test.for(ends)("whose program ends with $end", async ({ run, logged: expected }) => {
    const { workspace, logged } = workspaceOver({ run });
    expect(await acts[act](workspace)).toEqual({ kind: "refused" });
    expect(logged).toEqual([{ code: "sandbox-refused", sandbox: "S1", act, ...expected }]);
  });

  test("whose program does what it should, or does not answer", async () => {
    const { workspace, logged } = workspaceOver({});
    expect(await acts[act](workspace)).toMatchObject({
      kind: { read: "read", tips: "read", commit: "committed" }[act as string] ?? "done",
    });
    const silent = workspaceOver({ run: async () => ({ kind: "unreachable" }) });
    expect(await acts[act](silent.workspace)).toEqual({ kind: "silent" });
    expect([...logged, ...silent.logged]).toEqual([]);
  });
});

test("a transfer has 30 minutes and a program 5, and nothing that it started goes on", async () => {
  const asked: object[] = [];
  const { workspace } = workspaceOver({
    putFile: async (file) => {
      asked.push(file);
      return await works.putFile(file);
    },
    takeFile: async (file) => {
      asked.push(file);
      return await works.takeFile(file);
    },
    run: async (command) => {
      asked.push(command);
      return await works.run(command);
    },
  });
  await workspace.fill(to);
  await workspace.check({ sandbox: "S1" });
  await workspace.read(where);
  await workspace.take(delivery);
  await workspace.tips({ ...where, seconds: 60 });
  await workspace.take({ ...delivery, seconds: 60 });
  const program = { invocation: null, cwd: "/workspace", seconds: 300 };
  const programs = [{ ...program, id: "k1" }, program, program, program];
  const taken = { seconds: 300, maxBytes: 1024 ** 3, into: delivery.into };
  const short = { ...program, seconds: 60 };
  const expected = [{ seconds: 1800 }, ...programs, taken, short, short, { ...taken, seconds: 60 }];
  expect(asked).toMatchObject(expected);
});

test("the state is read whole, or it is refused", async () => {
  const stateOf = async (lines: readonly string[]) =>
    await acts.read(workspaceOver({ run: async () => finished(0, lines.join("\n")) }).workspace);
  const names = Array.from({ length: 20 }, (_, index) => `${index}.ts`);
  const state = {
    head: commit,
    branch: null,
    onlyThere: { commits: [{ commit, subject: "ajusta o parser" }], isCut: true },
    isOnBranch: false,
    hasStash: true,
    isOperationPending: false,
    uncommitted: { total: 21, names },
    untracked: { total: 0, names: [] },
    nested: { total: 1, names: ["web/"] },
  };
  expect(await stateOf(stateLines)).toEqual({ kind: "read", state });
  const inBranch = stateLines.with(1, `branch ${commit}`).with(4, `at refs/heads/${to.branch}`);
  expect(await stateOf(inBranch)).toEqual({
    kind: "read",
    state: { ...state, branch: commit, isOnBranch: true },
  });
  // It says two things that cannot be true together.
  const other = inBranch.with(1, `branch ${"2".repeat(40)}`);
  expect(await stateOf(other)).toMatchObject({ state: { isOnBranch: false } });
  const nowhere = inBranch.with(0, "head -").with(1, "branch -");
  expect(await stateOf(nowhere)).toMatchObject({ state: { isOnBranch: false } });

  for (const wrong of [
    stateLines.with(0, "head HEAD"),
    stateLines.with(1, `branch --all`),
    stateLines.with(5, "stash maybe"),
    stateLines.with(2, "cut maybe"),
    stateLines.with(3, "- c1 subject"),
    stateLines.toSpliced(8, 0, "- one more"),
    stateLines.toSpliced(-2, 1),
    ["x", ...stateLines],
    [...stateLines, "x"],
  ])
    expect(await stateOf(wrong)).toEqual({ kind: "refused" });
});

test.for<{ answer: Awaited<ReturnType<Operation["takeFile"]>>; kind: string }>([
  { answer: { kind: "taken", bytes: 9 }, kind: "done" },
  { answer: { kind: "unreachable" }, kind: "silent" },
  { answer: { kind: "too-large", bytes: 2 ** 31 }, kind: "too-large" },
  { answer: { kind: "missing" }, kind: "refused" },
  { answer: { kind: "not-a-file" }, kind: "refused" },
  { answer: { kind: "denied", detail: "no" }, kind: "refused" },
  { answer: { kind: "refused", reason }, kind: "refused" },
])("a delivery that is $answer.kind", async ({ answer, kind }) => {
  const { workspace } = workspaceOver({ takeFile: async () => answer });
  expect(await workspace.take(delivery)).toEqual({ kind });
});

test("a bundle that does not arrive runs nothing", async () => {
  const full = "no space left on device";
  const denied = workspaceOver({
    putFile: async () => ({ kind: "denied", detail: full }),
    run: neverRuns,
  });
  expect(await denied.workspace.fill(to)).toEqual({ kind: "refused" });
  const put = { code: "sandbox-refused", sandbox: "S1", act: "put" };
  expect(denied.logged).toEqual([{ ...put, answer: "denied", detail: full }]);

  const silent = workspaceOver({
    putFile: async () => ({ kind: "unreachable" }),
    run: neverRuns,
  });
  expect(await silent.workspace.fill(to)).toEqual({ kind: "silent" });
});

test("a failure of this machine is not of the sandbox", async () => {
  const { workspace } = workspaceOver({
    putFile: async () => {
      throw Object.assign(new Error("read"), { code: "EIO" });
    },
  });
  await expect(workspace.fill(to)).rejects.toThrow("read");
});

test("only a command that is known to be over is ended", async () => {
  const end = (operation: Partial<Operation>) =>
    workspaceOver(operation).workspace.end({ sandbox: "S1", command: "k1" });
  expect(await end({})).toEqual({ kind: "done" });
  expect(await end({ interrupt: async () => ({ kind: "unreachable" }) })).toEqual({
    kind: "silent",
  });
  const refused = { kind: "refused", reason } as const;
  expect(await end({ interrupt: async () => refused })).toEqual({ kind: "refused" });
});

// From here on, what is proved is what `sh` and `git` do.

/** Runs a program in a folder of the test. */
async function sandboxFor(t: TestContext, image?: Record<string, string>) {
  const folder = await temporaryFolder(t);
  const local = (path: string) => join(folder, path);
  await mkdir(local("/workspace"));
  const run = async (program: string, ...args: readonly string[]) => {
    const { signal } = new AbortController();
    const argv = ["sh", "-c", program, "factory", ...args];
    const command = { resource: "S1", invocation: null, cwd: "/workspace", seconds: 10 };
    return await runHere(image)({ ...command, argv, signal, local });
  };
  return { local, run };
}

test("the check fails without the code, or in a disk that takes no file, and leaves nothing", async (t) => {
  const { local, run } = await sandboxFor(t);
  const check = (probe: string) => run(checkProgram, "/workspace/checkout", probe);
  expect(await check("/workspace/transfer/probe")).toMatchObject({ exitCode: 1 });
  await mkdir(local("/workspace/checkout"));
  expect(await check("/workspace/transfer/probe")).toMatchObject({ exitCode: 1 });
  await mkdir(local("/workspace/checkout/.git"));
  const there = { exitCode: 0, stdout: Buffer.from("there\n") };
  expect(await check("/workspace/transfer/probe")).toMatchObject(there);
  expect(await readdir(local("/workspace/transfer"))).toEqual([]);
  // This one opens, and takes nothing.
  await symlink("/dev/full", local("/workspace/full"));
  expect(await check("/workspace/full")).toMatchObject({ exitCode: 1 });
  expect(await readdir(local("/workspace"))).toEqual(["checkout", "transfer"]);
});

test("the code fails with a bundle that arrived by halves", async (t) => {
  const { local, run } = await sandboxFor(t);
  await writeFile(local("/workspace/half"), "# v2 git bundle\n");
  const args = ["/workspace/checkout", "/workspace/half", "main", "refs/a:refs/heads/main"];
  const ran = await run(fillProgram, ...args);
  expect(ran).not.toMatchObject({ exitCode: 0 });
  expect(ran).toMatchObject({ stdout: Buffer.alloc(0) });
});

test("the code goes and comes with only the tools that an image has to have, however its `git` is set", async (t) => {
  const image = await temporaryFolder(t);
  for (const tool of ["cat", "cp", "grep", "head", "mkdir", "mv", "rm", "sed", "sh", "sort", "wc"])
    await symlink(`/bin/${tool}`, join(image, tool));
  await writeFile(join(image, "gitconfig"), "[broken");
  const script = `#!/bin/sh
export GIT_CONFIG_SYSTEM='${image}/gitconfig' GIT_DEFAULT_HASH=sha256
PATH='${process.env["PATH"]}' exec git "$@"
`;
  await writeFile(join(image, "git"), script, { mode: 0o755 });
  const { local, run } = await sandboxFor(t, { PATH: image, GIT_DIR: "/nowhere" });
  const source = local("/workspace/source");
  await mkdir(source);
  await git(source, ["init", "--quiet", "--bare"]);
  const made = await commitTo(source, "refs/a", "a1");
  await git(source, ["bundle", "create", "--quiet", local("/workspace/bundle"), "refs/a"]);

  const args = ["/workspace/checkout", "/workspace/bundle", "main", "refs/a:refs/heads/main"];
  const filled = { exitCode: 0, stdout: Buffer.from(`${made}\n`) };
  expect(await run(fillProgram, ...args)).toMatchObject(filled);

  const checkout = ["/workspace/checkout", "/workspace/control"] as const;
  const names = Array.from({ length: 21 }, (_, index) => `new${index + 10}${"x".repeat(240)}y.txt`);
  for (const name of names) await writeFile(local(`/workspace/checkout/${name}`), "");
  await writeFile(local("/workspace/checkout/code.txt"), "changed");
  const read = await run(readProgram, ...checkout, "main", made);
  assert("stdout" in read);
  expect(Buffer.from(read.stdout).toString().split("\n")).toEqual([
    `head ${made}`,
    `branch ${made}`,
    "cut no",
    `- ${made} a1`,
    "at refs/heads/main",
    "stash no",
    "operation no",
    "uncommitted 1",
    "- code.txt",
    "untracked 21",
    ...names.slice(0, 20).map((name) => `- ${name.slice(0, 255)}`),
    "nested 0",
    "end",
    "",
  ]);
  const out = "/workspace/transfer/out";
  // Of one that was killed in the middle.
  await mkdir(local("/workspace/transfer"));
  await writeFile(local(`${out}.lock`), "");
  // What the agent threw away is not a reason to fail.
  expect(await run(bundleProgram, ...checkout, out, made, commit)).toMatchObject({
    exitCode: 0,
    stdout: Buffer.from("bundled\n"),
  });
  const heads = await git(source, ["bundle", "list-heads", local(out)]);
  expect(heads).toBe(`${made} refs/factory/${made}`);
  expect(await run(bundleProgram, ...checkout, out, made, made)).not.toMatchObject({ exitCode: 0 });
});

test("a program that lost its contact, and goes on, changes nothing of another one", async (t) => {
  const image = await temporaryFolder(t);
  const [held, go] = [join(image, "held"), join(image, "go")];
  // The first one that compares the files waits there.
  const script = `#!/bin/sh
PATH='${process.env["PATH"]}'
case "$*" in *diff-files*) if mkdir '${held}' 2> /dev/null; then while ! test -e '${go}'; do sleep 0.02; done; fi;; esac
exec git "$@"
`;
  await writeFile(join(image, "git"), script, { mode: 0o755 });
  const { local, run } = await sandboxFor(t, { PATH: `${image}:${process.env["PATH"]}` });
  const repository = local("/workspace/checkout/.git");
  await mkdir(repository, { recursive: true });
  await git(repository, ["init", "--quiet", "--bare"]);
  const made = await commitTo(repository, "refs/heads/main", "a1");
  await git(repository, ["config", "core.bare", "false"]);
  await git(repository, ["symbolic-ref", "HEAD", "refs/heads/main"]);
  await writeFile(local("/workspace/checkout/code.txt"), "changed");
  // Of one that was killed: Linux never gives this number to a process.
  await mkdir(local("/workspace/control/4194305"), { recursive: true });

  const checkout = ["/workspace/checkout", "/workspace/control"] as const;
  const reading = run(readProgram, ...checkout, "main", made);
  await vi.waitFor(() => access(held), 5000);
  expect(await run(emergencyProgram, ...checkout, made, "x")).toMatchObject({ exitCode: 0 });
  await writeFile(go, "");
  const read = await reading;
  assert("stdout" in read);
  expect(Buffer.from(read.stdout).toString()).toContain("uncommitted 1\n- code.txt\n");
  expect(await readdir(local("/workspace/control"))).toEqual([]);
});

test("a state that cannot be read to the end does not look like one", async (t) => {
  const { local, run } = await sandboxFor(t);
  const read = () => run(readProgram, "/workspace/checkout", "/workspace/control", "main", commit);
  expect(await read()).not.toMatchObject({ exitCode: 0 });
  const repository = local("/workspace/checkout/.git");
  await mkdir(repository, { recursive: true });
  await git(repository, ["init", "--quiet", "--bare"]);
  await commitTo(repository, "refs/heads/main", "a1");
  await git(repository, ["symbolic-ref", "HEAD", "refs/heads/main"]);
  const told = async () => {
    const answer = await read();
    assert("stdout" in answer);
    return Buffer.from(answer.stdout).toString();
  };
  expect(await told()).toContain("stash no");
  // What `rebase --autostash` and `merge --autostash` took from the folder.
  await mkdir(join(repository, "rebase-merge"));
  await mkdir(join(repository, "rebase-apply"));
  for (const name of ["rebase-merge/autostash", "rebase-apply/autostash", "MERGE_AUTOSTASH"]) {
    await writeFile(join(repository, name), `${commit}\n`);
    expect(await told()).toContain("stash yes");
    await rm(join(repository, name));
  }
  const tree = await git(repository, ["rev-parse", "main^{tree}"]);
  await rm(join(repository, "objects", tree.slice(0, 2), tree.slice(2)));
  expect(await read()).not.toMatchObject({ exitCode: 0 });
});

test("the commits that the Installation does not have are told, up to a limit, and what they say is cut", async (t) => {
  const { local, run } = await sandboxFor(t);
  const repository = local("/workspace/checkout/.git");
  await mkdir(repository, { recursive: true });
  await git(repository, ["init", "--quiet", "--bare"]);
  await git(repository, ["symbolic-ref", "HEAD", "refs/heads/other"]);
  const old = await commitTo(repository, "refs/heads/main", "a1");
  const made = Array.from({ length: 199 }, (_, index) => {
    const from = index === 0 ? `from ${old}\n` : "";
    return `commit refs/heads/main\ncommitter T <t@example.invalid> ${index + 1} +0000\ndata 2\nx\n${from}`;
  });
  await git(repository, ["fast-import", "--quiet"], made.join(""));
  const tip = await git(repository, ["rev-parse", "main"]);

  const workspace = createSandboxWorkspace({
    sandboxOperation: {
      ...works,
      run: async ({ argv }) => {
        const ran = await run(argv[2]!, ...argv.slice(4));
        assert("stdout" in ran);
        return { ...finished(0, ""), stdout: Buffer.from(ran.stdout as Uint8Array) };
      },
    },
    log: () => {},
  });
  const tips = async (...known: readonly string[]) => {
    const read = await workspace.tips({ sandbox: "S1", branch: "main", known });
    assert(read.kind === "read");
    return read.tips;
  };
  // One of the known commits is not there any more.
  const nowhere = "1".repeat(40);
  const { onlyThere, ...at } = await tips(old, nowhere);
  expect(at).toEqual({ head: null, branch: tip });
  expect(onlyThere.isCut).toBe(false);
  expect(onlyThere.commits).toHaveLength(199);
  expect(onlyThere.commits[0]).toEqual({ commit: tip, subject: "x" });

  const long = await commitTo(repository, "refs/heads/main", `${"x".repeat(199)}ção\n\nbody`);
  await commitTo(repository, "refs/heads/other", "beside");
  const more = await tips(old);
  expect(more.onlyThere.isCut).toBe(true);
  expect(more.onlyThere.commits).toHaveLength(200);
  expect(more.onlyThere.commits).toContainEqual({ commit: long, subject: "x".repeat(199) });

  // Nobody can list what comes before one that is gone, and the rest is told all the same.
  await rm(join(repository, "objects"), { recursive: true });
  await mkdir(join(repository, "objects"));
  await git(repository, ["update-ref", "--no-deref", "-d", "refs/heads/main"]);
  expect(await tips(old)).toEqual({
    head: null,
    branch: null,
    onlyThere: { commits: [], isCut: true },
  });
});

test("large files go as they are, because to look for what they have in common takes longer than the deadline", async (t) => {
  const size = 2_000_000;
  const { local, run } = await sandboxFor(t);
  const source = local("/workspace/checkout");
  await mkdir(source);
  await git(source, ["init", "--quiet", "--bare"]);
  const bytes = randomBytes(size);
  let entries = "";
  for (const name of ["one", "two"]) {
    const write = ["hash-object", "-w", "--stdin"];
    const blob = await git(source, write, Buffer.concat([bytes, Buffer.from(name)]));
    entries += `100644 blob ${blob}\t${name}\n`;
  }
  const tree = await git(source, ["mktree"], entries);
  const identity = ["-c", "user.name=x", "-c", "user.email=x@example.invalid"];
  const made = await git(source, [...identity, "commit-tree", "-m", "x", tree]);
  const args = ["/workspace/checkout", "/workspace/control", "/workspace/transfer/out", made];
  expect(await run(bundleProgram, ...args)).toMatchObject({ exitCode: 0 });
  expect((await stat(local("/workspace/transfer/out"))).size).toBeGreaterThan(2 * size);
});
