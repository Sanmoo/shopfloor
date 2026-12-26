import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { isRunning } from "./is-running.ts";
import { createPrograms } from "./programs.ts";
import { waitUntil } from "./wait-until.ts";

const cwd = import.meta.dirname;

/** It ends by itself: nothing can clean up after a SIGKILL of the whole validation. */
const loop = `require("node:fs").writeFileSync(process.argv[1], String(process.pid));
  for (const end = Date.now() + 60_000; Date.now() < end; );`;

async function textIn(file: string): Promise<string> {
  await waitUntil(`a text in ${file}`, () => existsSync(file) && readFileSync(file, "utf8") !== "");
  return readFileSync(file, "utf8").trim();
}

await test("a program gives its exit code and what it wrote", async () => {
  using programs = createPrograms();
  assert.deepEqual(await programs.run("sh", ["-c", "echo out; echo err >&2; exit 3"], { cwd }), {
    exitCode: 3,
    stdout: "out\n",
    stderr: "err\n",
  });
});

await test("a program that is not there rejects", async () => {
  using programs = createPrograms();
  await assert.rejects(programs.run("/nonexistent", [], { cwd }), /ENOENT/);
});

await test("the end kills the whole tree: a synchronous loop, an orphan and a new session", async () => {
  const pids: string[] = [];
  let folder: string;
  let exitCode: Promise<number | null>;
  {
    using programs = createPrograms();
    folder = programs.folder;
    const pidFile = (name: string) => join(folder, name);
    const script = `
      "$0" -e '${loop}' ${pidFile("loop")} &
      (setsid "$0" -e '${loop}' ${pidFile("orphan")} &)
      env -i setsid "$0" -e '${loop}' ${pidFile("session")} &
      echo $$ > ${pidFile("shell")}
      wait`;
    exitCode = programs
      .run("sh", ["-c", script, process.execPath], { cwd })
      .then((output) => output.exitCode)
      // Its files left with the folder.
      .catch(() => null);
    for (const name of ["loop", "orphan", "session", "shell"]) {
      pids.push(await textIn(pidFile(name)));
    }
    assert.deepEqual(pids.map(isRunning), [true, true, true, true]);
  }
  assert.equal(await exitCode, null);
  await waitUntil("the end of the whole tree", () => !pids.some(isRunning));
  assert.equal(existsSync(folder), false);
});

// The entry point of the tests exits by itself when a test that reached its limit is still running.
for (const [end, exitCode] of [
  ["SIGINT", 1],
  ["SIGTERM", 1],
  ["SIGHUP", 1],
  ["exit", 5],
] as const) {
  await test(`a process interrupted by ${end} leaves nothing behind`, async () => {
    using programs = createPrograms();
    const [ownerFile, loopFile] = ["owner", "loop"].map((name) => join(programs.folder, name));
    assert.ok(ownerFile && loopFile);
    const owner = `
      import { existsSync, readFileSync, writeFileSync } from "node:fs";
      import { createPrograms } from ${JSON.stringify(import.meta.resolve("./programs.ts"))};
      const [ownerFile, loopFile, loop, end] = process.argv.slice(1);
      using programs = createPrograms();
      const options = { cwd: programs.folder };
      const running = programs.run("setsid", [process.execPath, "-e", loop, loopFile], options);
      const started = () => existsSync(loopFile) && readFileSync(loopFile, "utf8") !== "";
      if (end === "exit") setInterval(() => started() && process.exit(5), 10);
      writeFileSync(ownerFile, process.pid + " " + programs.folder);
      await running;`;
    const args = ["--input-type=module", "-e", owner, ownerFile, loopFile, loop, end];
    const ended = programs.run(process.execPath, args, { cwd });
    const [pid = "", folder = ""] = (await textIn(ownerFile)).split(" ");
    const loopPid = await textIn(loopFile);
    if (end !== "exit") process.kill(Number(pid), end);
    assert.equal((await ended).exitCode, exitCode);
    await waitUntil("the end of the loop", () => !isRunning(loopPid));
    assert.equal(existsSync(folder), false);
  });
}
