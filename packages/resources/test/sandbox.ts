import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync } from "node:fs";
import { mkdir, mkdtemp, open, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { runCommand } from "@factory/shared/command";
import { controlledClock } from "@factory/shared/controlled-clock";
import { afterAll, expect, onTestFinished } from "vitest";
import { createSandboxLink } from "../src/adapters/sandbox-link.ts";
import type { SandboxTransport } from "../src/adapters/sandbox-transport.ts";

const folder = mkdtempSync(join(tmpdir(), "factory-program-"));
afterAll(() => rm(folder, { recursive: true }));

let built: Promise<string> | undefined;
/** Compiled once in each test process. The first time in a machine is slow: a `beforeAll` gives it 120 seconds. */
export const builtProgram = (): Promise<string> => (built ??= build());

async function build(): Promise<string> {
  const program = join(folder, "factory-sandbox");
  const outcome = await runCommand({
    file: "go",
    args: ["build", "-o", program, "."],
    cwd: fileURLToPath(new URL("../src/adapters/sandbox-program", import.meta.url)),
    env: { HOME: homedir(), CGO_ENABLED: "0" },
    timeoutSeconds: 110,
    maxOutputBytes: 1_000_000,
  });
  if (outcome.kind === "not-started")
    throw new Error(
      `install Go: these tests compile the program of the sandbox (${outcome.reason})`,
    );
  if (outcome.kind !== "exited" || outcome.code !== 0)
    throw new Error(`go build: ${outcome.kind === "exited" ? outcome.stderr : outcome.kind}`);
  return program;
}

const isolated = ["--user", "--map-auto", "--map-root-user"];
const namespaces = [
  "--mount",
  "--net",
  "--cgroup",
  "--pid",
  "--mount-proc",
  "--fork",
  "--kill-child",
];

/**
 * The root of the sandbox, and then a server for each line that comes. With `restart`, everything that runs ends first, as in a
 * machine that starts again with its disk. With `fall`, only the server ends, and who watches it starts another one.
 */
const machine = `
set -e
cd "$1"
mkdir usr factory workspace; mkdir -m 1777 tmp
for folder in bin sbin lib lib64; do ln -s usr/$folder $folder; done
mount -o bind,ro /usr usr
# The Docker of who runs the test must never start.
touch ../hidden
for folder in local/sbin local/bin sbin bin; do
  if test -e usr/$folder/dockerd; then mount -o bind ../hidden usr/$folder/dockerd; fi
done
echo '{"uid":1000,"gid":1000,"groups":[1000],"env":["PATH=/usr/bin:/bin","COLOR=blue"]}' > factory/image.json
chown 1000:1000 workspace
while read -r line; do if test "$line" = restart; then kill -9 -1; echo restarted; continue; fi
  if test "$line" = fall; then
    server=$(pgrep -f '^/proc/self/exe server '); kill -9 $server
    while kill -0 $server 2> /dev/null; do sleep 0.01; done
  fi
  "$2" serve --socket "$3" --root "$1" --resource r1 --detach; echo started; done`;

/** A sandbox with the real program, and a link to it by a small transport, like the one of a provider. */
export async function sandbox() {
  const program = await builtProgram();
  const place = await mkdtemp(join(tmpdir(), "factory-sandbox-"));
  const root = join(place, "root");
  const socket = join(place, "socket");
  await mkdir(root);
  const shell = spawn(
    "unshare",
    [...isolated, ...namespaces, "sh", "-c", machine, "sh", root, program, socket],
    {
      env: { PATH: process.env["PATH"] },
      stdio: ["pipe", "pipe", "inherit"],
    },
  );
  const ended = once(shell, "exit");
  const lines = createInterface(shell.stdout)[Symbol.asyncIterator]();
  let isOff = false;
  /** Everything in the machine ends with the shell. */
  function turnOff() {
    isOff = true;
    shell.stdin.end();
  }
  /** What still runs of this machine, inside or outside of it. */
  async function running(): Promise<readonly string[]> {
    if (isOff) await ended;
    const processes = await Promise.all(
      (await readdir("/proc"))
        .filter((name) => /^\d+$/.test(name))
        // One that ended meanwhile is not there any more.
        .map((pid) => readFile(`/proc/${pid}/cmdline`, "utf8").catch(() => "")),
    );
    return processes.filter((line) => line.includes(place));
  }
  onTestFinished(async () => {
    turnOff();
    expect(await running()).toEqual([]);
    // What belongs to the user 1000 has another owner outside.
    await once(spawn("unshare", [...isolated, "rm", "-r", place]), "exit");
  });

  const pathOf = (name: string) => join(root, "factory/transfers", name);
  const transport: SandboxTransport = {
    async start() {
      shell.stdin.write("\n");
      if ((await lines.next()).value !== "started") throw new Error("the machine ended");
    },
    async exchange(request) {
      const outcome = await runCommand({
        file: program,
        args: ["call", "--socket", socket],
        cwd: place,
        env:
          "text" in request
            ? { FACTORY_REQUEST: request.text }
            : { FACTORY_REQUEST_FILE: pathOf(request.name) },
        timeoutSeconds: 60,
        maxOutputBytes: 512 * 1024,
      });
      if (outcome.kind !== "exited" || outcome.code !== 0)
        throw new Error(outcome.kind === "exited" ? outcome.stderr : outcome.kind);
      return Buffer.from(outcome.stdout).toString();
    },
    async write(name, content) {
      await mkdir(dirname(pathOf(name)), { recursive: true });
      await writeFile(pathOf(name), content);
    },
    async read(name, maxBytes) {
      await using file = await open(pathOf(name));
      if ((await file.stat()).size > maxBytes) throw new Error("too large");
      return await file.readFile();
    },
  };

  /** Nothing runs any more, and the disk is as it was. */
  async function restart() {
    shell.stdin.write("restart\n");
    if ((await lines.next()).value !== "restarted") throw new Error("the machine ended");
  }

  /** Answers when another server accepts. */
  async function fall() {
    shell.stdin.write("fall\n");
    if ((await lines.next()).value !== "started") throw new Error("the machine ended");
  }

  // Who sleeps moves the clock: nothing else in a test waits for it.
  const controlled = controlledClock("2026-12-28T10:00:00.000Z");
  const clock = { ...controlled, sleep: (ms: number) => controlled.advance(ms) };
  /** What the calls of the link do next, in order. After it, they work. */
  const failures: ("before it leaves" | "after the answer" | null)[] = [];
  const calls: { at: number; name: string; input: unknown[] }[] = [];
  const watched =
    <Input extends unknown[], T>(name: string, work: (...input: Input) => Promise<T>) =>
    async (...input: Input): Promise<T> => {
      calls.push({ at: clock.elapsed() / 1000, name, input });
      const failure = failures.shift();
      if (failure === "before it leaves") throw new Error("the connection fell");
      const answer = await work(...input);
      if (failure === "after the answer") throw new Error("the connection fell");
      return answer;
    };
  return {
    root,
    place,
    transport,
    restart,
    fall,
    turnOff,
    running,
    clock,
    failures,
    calls,
    /** `change`: what the test puts in the place of a call. */
    link: (change: Partial<SandboxTransport> = {}) => {
      const { start, exchange, write, read } = { ...transport, ...change };
      return createSandboxLink(
        {
          start: watched("start", start),
          exchange: watched("exchange", exchange),
          write: watched("write", write),
          read: watched("read", read),
        },
        clock,
      );
    },
  };
}
