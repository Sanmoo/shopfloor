import { getEventListeners } from "node:events";
import { existsSync, readdirSync, readlinkSync } from "node:fs";
import { mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, onTestFinished, test, vi } from "vitest";
import { type Command, runCommand, runGit } from "../../src/command/index.ts";

let folder: string;
beforeEach(async () => {
  folder = await mkdtemp(join(tmpdir(), "command-"));
});
afterEach(async () => {
  for (const pid of processes()) {
    try {
      process.kill(pid, "SIGKILL");
    } catch {
      // It ended by itself in the meantime.
    }
  }
  await rm(folder, { recursive: true });
});

/** What the system says that is running in the folder of the test, or below it. */
function processes(): number[] {
  return readdirSync("/proc")
    .map(Number)
    .filter((pid) => {
      try {
        return pid > 0 && readlinkSync(`/proc/${pid}/cwd`).startsWith(folder);
      } catch {
        // It ended, or belongs to another user.
        return false;
      }
    });
}

const nobodyIsLeft = () => expect.poll(processes, { timeout: 5000 }).toEqual([]);

/** A script, with limits that it does not reach. */
const script = (text: string, change: Partial<Command> = {}): Command => ({
  file: "sh",
  args: ["-c", text],
  cwd: folder,
  env: {},
  timeoutSeconds: 60,
  maxOutputBytes: 100_000,
  ...change,
});

test("a program that exits answers its code and what it wrote, byte by byte", async () => {
  const input = Uint8Array.of(0xff, 0, 0x0a);
  const outcome = await runCommand(script("cat; echo não >&2; exit 3", { input }));

  expect(outcome).toEqual({
    kind: "exited",
    code: 3,
    stdout: Buffer.from(input),
    stderr: "não\n",
  });
});

test("a program that ended leaves neither a timer nor a listener", async () => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  try {
    const { signal } = new AbortController();
    await runCommand(script("", { signal }));

    expect(vi.getTimerCount()).toBe(0);
    expect(getEventListeners(signal, "abort")).toEqual([]);
  } finally {
    vi.useRealTimers();
  }
});

test("a program may close its input without reading it", async () => {
  // Vitest hides an EPIPE that nobody handles, and it would end the Controller.
  const uncaught = vi.fn<(error: Error) => void>();
  process.on("uncaughtException", uncaught);
  try {
    const input = "x".repeat(1_000_000);
    const outcome = await runCommand(script("exec <&-; sleep 0.2", { input }));

    expect(outcome).toMatchObject({ kind: "exited", code: 0 });
    expect(uncaught).not.toHaveBeenCalled();
  } finally {
    process.off("uncaughtException", uncaught);
  }
});

test("a program sees only PATH and the given environment", async () => {
  const outcome = await runCommand(script("", { file: "env", args: [], env: { GIVEN: "yes" } }));

  expect(outcome).toMatchObject({
    stdout: Buffer.from(`PATH=${process.env["PATH"]}\nGIVEN=yes\n`),
  });
});

test("a program that a signal ends answers the signal", async () => {
  expect(await runCommand(script("kill -TERM $$"))).toEqual({ kind: "killed", signal: "SIGTERM" });
});

test("at the deadline, the grandchild dies too", async () => {
  // The deadline grows until the grandchild had time to start, however slow the machine is.
  for (let timeoutSeconds = 0.2; !existsSync(join(folder, "started")); timeoutSeconds *= 2) {
    const grandchild = "touch started; sleep 60 & wait";
    const outcome = await runCommand(script(`(${grandchild}) & wait`, { timeoutSeconds }));

    expect(outcome).toEqual({ kind: "timed-out" });
    await nobodyIsLeft();
  }
});

test("a process that left the group with the output open does not hold the answer", async () => {
  const kill = vi.spyOn(process, "kill");
  onTestFinished(() => kill.mockRestore());
  const left = "setsid sh -c 'touch left; sleep 60' & until [ -e left ]; do sleep 0.01; done";
  const outcome = await runCommand(script(left, { timeoutSeconds: 1 }));

  expect(outcome).toEqual({ kind: "timed-out" });
  // Only when the program ended: at the deadline, its number may already be of another one.
  expect(kill).toHaveBeenCalledOnce();
});

test("a child that keeps the output open does not hold the answer", async () => {
  const outcome = await runCommand(script("echo done; sleep 60 &", { timeoutSeconds: 5 }));

  expect(outcome).toMatchObject({ kind: "exited", code: 0, stdout: Buffer.from("done\n") });
  await nobodyIsLeft();
});

test("a child that closed its output does not outlive the program", async () => {
  const outcome = await runCommand(script("sleep 60 > /dev/null 2>&1 &"));

  expect(outcome).toMatchObject({ kind: "exited", code: 0 });
  await nobodyIsLeft();
});

test("the limit counts the two outputs together, and ends who does not stop writing", async () => {
  const limit = { maxOutputBytes: 5 };

  expect(await runCommand(script("printf 123; printf 45 >&2", limit))).toMatchObject({
    kind: "exited",
    stdout: Buffer.from("123"),
    stderr: "45",
  });
  expect(await runCommand(script("printf 123; printf 456 >&2", limit))).toEqual({
    kind: "output-too-large",
  });
  expect(await runCommand(script("yes & yes"))).toEqual({ kind: "output-too-large" });
  await nobodyIsLeft();
});

test("abort ends the whole group, and starts nothing when it came before", async () => {
  const controller = new AbortController();
  const { signal } = controller;
  const outcome = runCommand(script("sleep 60 & touch started; wait", { signal }));
  await vi.waitFor(() => expect(existsSync(join(folder, "started"))).toBe(true), 5000);
  controller.abort();

  expect(await outcome).toEqual({ kind: "aborted" });
  await nobodyIsLeft();
  expect(await runCommand(script("touch again", { signal }))).toEqual({ kind: "aborted" });
  expect(existsSync(join(folder, "again"))).toBe(false);
});

test("a program that does not start answers why, without the environment", async () => {
  expect(await runCommand(script("", { file: "no-such-program" }))).toEqual({
    kind: "not-started",
    reason: "no-such-program: ENOENT",
  });
  // Node throws here, with the value in the message.
  expect(await runCommand(script("", { env: { TOKEN: "secret\0" } }))).toEqual({
    kind: "not-started",
    reason: "sh: ERR_INVALID_ARG_VALUE",
  });
});

test("runGit ignores the configuration of the machine, and runs neither hook nor helper", async () => {
  const home = join(folder, "home");
  const marks = join(folder, "marks");
  const repository = join(folder, "repository");
  for (const path of [marks, repository, join(home, ".config/git")]) {
    await mkdir(path, { recursive: true });
  }
  const mark = async (name: string) => {
    const path = join(home, name);
    await writeFile(path, `#!/bin/sh\ntouch ${marks}/${name}\n`, { mode: 0o700 });
    return path;
  };
  await mark("pre-commit");
  const configuration = `
[core]
  hooksPath = ${home}
  fsmonitor = ${await mark("fsmonitor")}
[credential]
  helper = ${await mark("helper")}
[maintenance]
  auto = true
`;
  await writeFile(join(home, ".gitconfig"), configuration);
  await writeFile(join(home, "system"), configuration);
  await writeFile(join(home, ".config/git/ignore"), "file\n");

  const git = async (args: readonly string[], input?: string) => {
    return await runGit({
      ...script("", { cwd: repository }),
      args,
      ...(input !== undefined && { input }),
      env: {
        HOME: home,
        GIT_CONFIG_SYSTEM: join(home, "system"),
        GIT_AUTHOR_NAME: "Factory",
        GIT_AUTHOR_EMAIL: "factory@example.invalid",
        GIT_COMMITTER_NAME: "Factory",
        GIT_COMMITTER_EMAIL: "factory@example.invalid",
        // Writes in `stderr` each program that `git` runs.
        GIT_TRACE: "1",
      },
    });
  };

  expect(await git(["init"])).toMatchObject({ code: 0 });
  // The template of the machine brings examples of hooks.
  expect(await readdir(join(repository, ".git"))).not.toContain("hooks");
  await writeFile(join(repository, ".git/config"), configuration, { flag: "a" });
  await writeFile(join(repository, "file"), "content");
  expect(await git(["add", "file"])).toMatchObject({ code: 0 });
  const commit = await git(["commit", "-m", "subject"]);
  expect(commit).toMatchObject({ code: 0, stderr: expect.not.stringContaining("maintenance") });
  expect(
    await git(["credential", "fill"], "protocol=https\nhost=example.invalid\n\n"),
  ).toMatchObject({
    code: 128,
    stderr: expect.stringContaining("terminal prompts disabled"),
  });
  expect(await readdir(marks)).toEqual([]);

  const settings = await git(["config", "list", "--show-scope"]);
  expect(settings).toMatchObject({ code: 0 });
  const lines = String(settings.kind === "exited" && settings.stdout).split("\n");
  expect(lines.filter((line) => /^(system|global)/.test(line))).toEqual([]);
  expect(lines).toEqual(
    expect.arrayContaining([
      "command\tcore.fsync=all",
      "command\thttp.lowspeedlimit=1",
      "command\thttp.lowspeedtime=60",
    ]),
  );
  expect(await git(["var", "GIT_ATTR_SYSTEM"])).toMatchObject({ code: 1 });
});

test("runGit makes the repositories in the format of GitHub, whatever the default of git is", async () => {
  const git = async (...args: string[]) =>
    await runGit({ ...script(""), args, env: { GIT_DEFAULT_HASH: "sha256" } });

  expect(await git("init", "--bare")).toMatchObject({ code: 0 });
  expect(await git("rev-parse", "--show-object-format")).toMatchObject({
    stdout: Buffer.from("sha1\n"),
  });
});
