import { mkdir, readdir, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { SandboxOperation } from "@factory/resources/api/sandbox-operation";
import type { SandboxWorkspace } from "../../src/application/ports.ts";
import { describe, expect, test, type TestContext } from "vitest";
import { createSandboxWorkspace } from "../../src/adapters/sandbox-workspace.ts";
import { checkProgram, fillProgram } from "../../src/adapters/sandbox-programs.ts";
import { runHere } from "../sandbox.ts";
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
type Operation = Pick<SandboxOperation, "run" | "putFile" | "interrupt">;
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
const works: Operation = {
  putFile: async () => ({ kind: "put" }),
  interrupt: async () => ({ kind: "stopped" }),
  run: async ({ argv }) => finished(0, argv[2] === checkProgram ? "there\n" : `${commit}\n`),
};

function workspaceOver(operation: Partial<Operation>) {
  const logged: Record<string, unknown>[] = [];
  const log = (entry: Record<string, unknown>) => void logged.push(entry);
  return {
    logged,
    workspace: createSandboxWorkspace({ sandboxOperation: { ...works, ...operation }, log }),
  };
}

const acts: Record<"fill" | "check", (workspace: SandboxWorkspace) => Promise<unknown>> = {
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
describe.for(["fill", "check"] as const)("%s", (act) => {
  test.for(ends)("whose program ends with $end", async ({ run, logged: expected }) => {
    const { workspace, logged } = workspaceOver({ run });
    expect(await acts[act](workspace)).toEqual({ kind: "refused" });
    expect(logged).toEqual([{ code: "sandbox-refused", sandbox: "S1", act, ...expected }]);
  });

  test("whose program does what it should, or does not answer", async () => {
    const { workspace, logged } = workspaceOver({});
    expect(await acts[act](workspace)).toEqual({ kind: "done" });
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
    run: async (command) => {
      asked.push(command);
      return await works.run(command);
    },
  });
  await workspace.fill(to);
  await workspace.check({ sandbox: "S1" });
  const program = { invocation: null, cwd: "/workspace", seconds: 300 };
  expect(asked).toMatchObject([{ seconds: 1800 }, { ...program, id: "k1" }, program]);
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

test("the code arrives with only the tools that an image has to have, however its `git` is set", async (t) => {
  const image = await temporaryFolder(t);
  for (const tool of ["rm", "sed", "sh"]) await symlink(`/bin/${tool}`, join(image, tool));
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
});
