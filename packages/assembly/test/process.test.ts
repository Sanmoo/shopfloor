import { spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync } from "node:fs";
import { mkdir, readdir, symlink, writeFile } from "node:fs/promises";
import { delimiter, join } from "node:path";
import { openInstallation } from "@factory/administration/module";
import { systemClock } from "@factory/shared/clock";
import { runCommand } from "@factory/shared/command";
import { assert, beforeAll, expect, test, vi } from "vitest";
import { isAttending } from "../src/client.ts";
import { fasterBy, installedFor, keepCompiled, programs } from "./installed.ts";

beforeAll(keepCompiled);

test.for(["20.19.0", "26.5.1", "26.15.0", "27.15.1"])(
  "Node %s is refused, without loading any `.ts`",
  async (version, t) => {
    const { root, run } = await installedFor(t, { hasPackages: false });
    const versions = `{ ...process.versions, node: "${version}" }`;
    const { code, lines } = await run("factory run", {
      before: `Object.defineProperty(process, "versions", { value: ${versions} })`,
    }).ended();

    const reason = `O Node ${version} não serve. A Factory pede \`>= 26.15.1 < 27\`.`;
    const at = expect.stringMatching(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/) as string;
    expect(code).toBe(2);
    expect(lines[1]).toBe(reason);
    expect([lines[0]!, lines[2]!].map((line) => JSON.parse(line) as unknown)).toEqual([
      { code: "controller-starting", at, module: "assembly" },
      { code: "start-refused", reasons: [reason], at, module: "assembly" },
    ]);
    expect(await readdir(root)).toEqual(["config.yaml", "factory", "releases"]);
  },
);

test("a machine that cannot isolate an agent is refused, with everything else that it lacks", async (t) => {
  const { root } = await installedFor(t);
  const folder = join(root, "programs");
  await mkdir(folder);
  await symlink(process.execPath, join(folder, "node"));
  const before = await readdir(root);

  // A space where nobody may create another.
  const outcome = await runCommand({
    file: "/usr/bin/bwrap",
    args: [
      ..."--dev-bind / / --unshare-user --disable-userns".split(" "),
      join(root, "factory"),
      "run",
    ],
    cwd: root,
    env: { PATH: folder },
    timeoutSeconds: 9,
    maxOutputBytes: 10_000,
  });
  assert(outcome.kind === "exited");
  expect(outcome.code).toBe(2);
  expect(outcome.stderr.trimEnd().split("\n").slice(1, -1)).toEqual([
    "O `git` não foi encontrado. Instale a versão 2.47 ou posterior.",
    "O programa `flock` não foi encontrado. Instale o pacote `util-linux`.",
    expect.stringMatching(
      /^O `bwrap` não consegue isolar processos nesta máquina: .+ Libere os namespaces de usuário\./,
    ),
  ]);
  expect(await readdir(root)).toEqual(before);
});

/** When the Factory begins to listen to the signals. */
const onceListening = (work: string) =>
  `process.on("newListener", (name) => { if (name === "SIGINT") setImmediate(() => { ${work} }) })`;
const listening = onceListening('process.stderr.write("listening\\n")');

test("the signal of the host leads to the confirmed stop, also when it is repeated", async (t) => {
  const { run } = await installedFor(t);
  const { hasSaid, send, ended } = run("factory run", { before: listening });
  await hasSaid("listening");
  send("SIGINT");
  send("SIGINT");
  expect(await ended()).toMatchObject({ code: 0, signal: null });
});

test("a fall does not keep the next process out, which ends only the `git` that worked in its records", async (t) => {
  const { root, socket, run } = await installedFor(t);
  const fallen = run("factory run");
  await fallen.hasSaid("controller-started");
  fallen.send("SIGKILL");
  await fallen.ended();
  expect(existsSync(socket)).toBe(true);
  // They wait for what nobody writes.
  const [left, other] = [join(root, "records/engineering"), root].map((cwd) => {
    const git = spawn("git", ["hash-object", "--stdin"], {
      cwd,
      stdio: ["pipe", "ignore", "ignore"],
    });
    t.onTestFinished(() => void git.kill("SIGKILL"));
    return git;
  });
  const ended = once(left!, "exit");
  await run("factory run", { before: fasterBy(10) }).hasSaid("controller-started");
  expect(await ended).toEqual([null, "SIGKILL"]);
  expect(other).toMatchObject({ exitCode: null, signalCode: null });
});

test("one process attends the CLI, and another is refused", async (t) => {
  const { root, socket, run } = await installedFor(t);
  const attends = () => isAttending({ socket, release: "0.1.0", clock: systemClock });
  const first = run("factory run", { before: fasterBy(10) });
  await first.hasSaid("controller-started");
  const second = await run("factory run").ended();
  expect(second.code).toBe(2);
  expect(JSON.parse(second.lines.at(-1)!)).toMatchObject({ code: "start-refused" });
  expect(await attends()).toBe(true);
  first.send("SIGTERM");
  expect(await first.ended()).toMatchObject({ code: 0, signal: null });
  expect(existsSync(socket)).toBe(false);
  expect(await readdir(join(root, "records"))).toEqual([
    "administration",
    "definition",
    "engineering",
    "execution",
    "resources",
    "state.json",
    "steering",
  ]);
});

test("nobody reads what it says any more: it goes on, and the signal leads to the stop", async (t) => {
  const { run } = await installedFor(t);
  const saying = onceListening(`
    const say = () => process.stderr.write("more\\n", (failure) =>
      failure ? process.kill(process.pid, "SIGTERM") : setTimeout(say, 5));
    say();
  `);
  const { hasSaid, stopReading, ended } = run("factory run", { before: saying + fasterBy(10) });
  await hasSaid("more");
  stopReading();
  expect(await ended()).toMatchObject({ code: 0, signal: null });
});

test("during the wait for the lock, the signal ends the process, and there are no records", async (t) => {
  const { root, clock, run } = await installedFor(t);
  const held = await openInstallation({ root, release: "0.1.0", clock }).lock("cli");
  assert(held.kind === "held");
  t.onTestFinished(() => held.release());
  // The real program, which also tells when someone asks for the lock.
  const folder = join(root, "programs");
  const asked = join(folder, "asked");
  const script = `#!/bin/sh\n[ "$1" = --version ] || : > '${asked}'\nPATH='${programs}' exec flock "$@"\n`;
  await mkdir(folder);
  await writeFile(join(folder, "flock"), script, { mode: 0o700 });

  const { send, ended } = run("factory run", { path: [folder, programs].join(delimiter) });
  await vi.waitUntil(() => existsSync(asked), { interval: 5, timeout: 9000 });
  send("SIGTERM");
  expect(await ended()).toMatchObject({ code: null, signal: "SIGTERM" });
  expect(await readdir(root)).not.toContain("records");
});

test("what nobody caught ends the process with 1, and says why", async (t) => {
  const { run } = await installedFor(t);
  const { code, lines } = await run("factory run", {
    before: onceListening('throw new Error("broken")'),
  }).ended();

  expect(code).toBe(1);
  expect(JSON.parse(lines.at(-1)!)).toMatchObject({
    code: "controller-crashed",
    error: expect.stringContaining("Error: broken") as string,
  });
});
