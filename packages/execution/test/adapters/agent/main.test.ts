// The program itself, in another process: the coverage does not see it there.
import { fork } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, onTestFinished, test } from "vitest";

test("ends as soon as the channel closes", async () => {
  const root = await mkdtemp(join(tmpdir(), "agent-main-"));
  onTestFinished(() => rm(root, { recursive: true }));
  const program = join(import.meta.dirname, "../../../src/adapters/agent/main.ts");
  const idleAgent = join(import.meta.dirname, "../../doubles/idle-agent.ts");
  const child = fork(program, { execArgv: ["--import", idleAgent], env: { HOME: root } });
  const ended = once(child, "exit");
  await once(child, "message");
  child.disconnect();
  expect(await ended).toEqual([0, null]);
});
