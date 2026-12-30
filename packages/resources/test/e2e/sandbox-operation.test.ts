import { spawn } from "node:child_process";
import { once } from "node:events";
import { constants } from "node:os";
import { beforeAll, onTestFinished } from "vitest";
import {
  sandboxOperationContractTests,
  sandboxOperationStandIn,
  type TestCommand,
  type TestResult,
} from "../../api-test/sandbox-operation.ts";
import type { SandboxTransport } from "../../src/adapters/sandbox-transport.ts";
import { temporaryFolder } from "../folder.ts";
import { lizard } from "../neighbors.ts";
import { builtProgram } from "../sandbox.ts";
import { operable } from "./operable.ts";

/** Runs the command in the folder that plays the sandbox. */
async function runHere(command: TestCommand): Promise<TestResult> {
  const [file, ...args] = command.argv;
  const child = spawn(file!, args, {
    cwd: command.local(command.cwd),
    env: { PATH: process.env["PATH"], COLOR: "blue" },
    detached: true,
  });
  const end = () => {
    try {
      process.kill(-child.pid!, "SIGKILL");
    } catch {
      // Nobody is left in the group.
    }
  };
  let stdout = "";
  let stderr = "";
  child.stdout.setEncoding("latin1").on("data", (chunk: string) => (stdout += chunk));
  child.stderr.setEncoding("latin1").on("data", (chunk: string) => (stderr += chunk));
  let timedOut = false;
  const time = setTimeout(() => {
    timedOut = true;
    end();
  }, command.seconds * 1000);
  command.signal.addEventListener("abort", end);
  try {
    const [code, signal] = await once(child, "exit");
    if (command.invocation === null) end();
    else onTestFinished(end);
    if (!child.stdout.readableEnded) await once(child, "close");
    const output = { stdout: Buffer.from(stdout, "latin1"), stderr: Buffer.from(stderr, "latin1") };
    if (timedOut) return { ...output, timedOut };
    return { ...output, exitCode: code ?? 128 + constants.signals[signal as NodeJS.Signals] };
  } catch (error) {
    return { notStarted: (error as Error).message };
  } finally {
    clearTimeout(time);
  }
}

sandboxOperationContractTests("stand-in", async (t) => {
  const sandboxOperation = sandboxOperationStandIn(runHere);
  const resource = "S1";
  sandboxOperation.open(resource);
  sandboxOperation.end("S2");
  return {
    open: async () => sandboxOperation,
    resource,
    opening: "S2",
    user: process.getuid!(),
    folder: await temporaryFolder(t),
    release: async () => sandboxOperation.end(resource),
    disconnect: () => sandboxOperation.disconnect(resource),
    fall: async () => sandboxOperation.loseAnswer(resource, "c1"),
  };
});

beforeAll(async () => {
  await builtProgram();
}, 120_000);

sandboxOperationContractTests("real", async (t) => {
  let isFar = false;
  const reach = () => {
    if (isFar) throw new Error("the connection fell");
  };
  const change: Partial<SandboxTransport> = {};
  const { inside, resource, records, neighbors, world, clock, open, ...place } = await operable(
    t,
    change,
  );
  const { transport } = inside;
  change.exchange = async (...input) => {
    reach();
    return await transport.exchange(...input);
  };
  change.write = async (...input) => {
    reach();
    await transport.write(...input);
  };
  let { module } = place;

  // Another work, whose sandbox takes forever to be ready.
  neighbors.sandboxProviders.values = { providers: [lizard("main", 2)] };
  world.bootSeconds = Number.POSITIVE_INFINITY;
  const owner = { type: "work", unit: "W2" } as const;
  const image = { image: "m1", preparation: 1 };
  await module.slots.request({ id: "s2", owner });
  await module.sandboxes.request({ id: "r2", owner, slot: "s2", image });
  await clock.advance(0);
  const opening = records.read.one("SELECT id FROM resources WHERE request = 'r2'")!;
  return {
    async open() {
      module = await open();
      return module.sandboxOperation;
    },
    resource,
    opening: String(opening["id"]),
    user: 1000,
    folder: await temporaryFolder(t),
    async release() {
      await module.sandboxes.releaseUse({ resource });
      await module.sandboxPreservation.release({ resource });
    },
    disconnect: () => void (isFar = true),
    fall: inside.fall,
  };
});
