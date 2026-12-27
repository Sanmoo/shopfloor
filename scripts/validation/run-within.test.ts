import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { isRunning } from "./is-running.ts";
import { runProgram } from "./run-program.ts";
import { temporaryRepository } from "./temporary-repository.ts";
import { waitUntil } from "./wait-until.ts";

/** A test in a synchronous loop, which ends by itself: nothing cleans up after a SIGKILL of this one. */
const loop = `import { writeFileSync } from "node:fs";
writeFileSync(process.env.PID_FILE, String(process.pid));
for (const end = Date.now() + 60_000; Date.now() < end; );
`;

/** A process that runs the tests of a package through Turborepo, as the commands do. */
function start(seconds: number) {
  const { root } = temporaryRepository({
    "turbo.json": '{ "tasks": { "test": { "passThroughEnv": ["PID_FILE"] } } }',
    "packages/cli/package.json": JSON.stringify({
      name: "@factory/cli",
      scripts: { test: `node ${join(import.meta.dirname, "test-package.ts")}` },
    }),
    "packages/cli/test/loop.test.ts": loop,
  });
  const pidFile = join(root, "pid");
  const script = `
    import { runWithin } from ${JSON.stringify(import.meta.resolve("./run-within.ts"))};
    import { writeFileSync } from "node:fs";
    writeFileSync("owner", String(process.pid));
    const args = ["run", "test", "--ui=stream"];
    const options = { cwd: process.cwd(), env: { ...process.env, PID_FILE: ${JSON.stringify(pidFile)} } };
    process.exitCode = await runWithin(${seconds}, "node_modules/.bin/turbo", args, options);`;
  const args = ["--input-type=module", "-e", script];
  const ended = runProgram(process.execPath, args, { cwd: root });
  const pidIn = async (file: string) => {
    const read = () => (existsSync(file) ? readFileSync(file, "utf8") : "");
    await waitUntil(`a process in ${file}`, () => read() !== "");
    return read();
  };
  return { ended, loopPid: pidIn(pidFile), owner: pidIn(join(root, "owner")) };
}

const slow = { timeout: 30_000 };

await test("beyond the limit, it stops, leaves nothing alive and fails", slow, async () => {
  const { ended, loopPid } = start(3);
  const { exitCode, stdout } = await ended;
  assert.notEqual(exitCode, 0);
  assert.match(stdout, /^incompleta: a execução passou do limite de 3 s e parou$/m);
  assert.equal(isRunning(await loopPid), false);
});

await test("interrupted, it leaves nothing alive and fails", slow, async () => {
  const { ended, loopPid, owner } = start(60);
  const pid = await loopPid;
  process.kill(Number(await owner), "SIGINT");
  const { exitCode } = await ended;
  assert.notEqual(exitCode, 0);
  await waitUntil("the end of the loop", () => !isRunning(pid));
});
