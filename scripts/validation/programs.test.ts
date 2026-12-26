import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { setTimeout } from "node:timers/promises";
import { createPrograms } from "./programs.ts";

const cwd = import.meta.dirname;

async function textIn(file: string): Promise<string> {
  while (!existsSync(file) || readFileSync(file, "utf8") === "") await setTimeout(10);
  return readFileSync(file, "utf8").trim();
}

/** A killed process stays as a zombie until its new parent collects it. */
function isRunning(pid: string): boolean {
  if (!existsSync(`/proc/${pid}`)) return false;
  return !/\) Z /.test(readFileSync(`/proc/${pid}/stat`, "utf8"));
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
    const child = `require("node:fs").writeFileSync(process.argv[1], String(process.pid)); while (true);`;
    const script = `
      "$0" -e '${child}' ${pidFile("loop")} &
      (setsid "$0" -e '${child}' ${pidFile("orphan")} &)
      env -i setsid "$0" -e '${child}' ${pidFile("session")} &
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
  while (pids.some(isRunning)) await setTimeout(10);
  assert.equal(existsSync(folder), false);
});
