// The program itself, in another process: the coverage does not see it there.
import { fork } from "node:child_process";
import { once } from "node:events";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Log } from "@factory/shared/log";
import { beforeEach, expect, onTestFinished, test, vi } from "vitest";
import { agentProcesses } from "../../../src/adapters/agent-process/processes.ts";
import type { AgentHost } from "../../../src/application/agent-port.ts";
import { orderFor } from "./pi.ts";

let root: string;
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "agent-main-"));
  onTestFinished(() => rm(root, { recursive: true }));
});

test("ends as soon as the channel closes", async () => {
  const program = join(import.meta.dirname, "../../../src/adapters/agent/main.ts");
  const idleAgent = join(import.meta.dirname, "../../doubles/idle-agent.ts");
  const child = fork(program, { execArgv: ["--import", idleAgent], env: { HOME: root } });
  const ended = once(child, "exit");
  await once(child, "message");
  child.disconnect();
  expect(await ended).toEqual([0, null]);
});

test("opens Pi in its own space, where no provider exists yet", async () => {
  const processes = agentProcesses({ directory: join(root, "records"), log: vi.fn<Log>() });
  const copy = join(root, "copy");
  await mkdir(copy);
  const order = {
    ...orderFor(copy),
    views: [{ from: copy, at: copy }],
  };
  const agent = processes.create(order, {} as AgentHost);
  expect(await agent.ready).toEqual({
    kind: "not-started",
    reason: expect.stringContaining('Aberto: {"model":"unknown/unknown"'),
  });
  await vi.waitUntil(async () => (await processes.read(order.invocation, null)) === "gone", {
    timeout: 5000,
  });
});
