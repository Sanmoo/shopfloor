import { existsSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { beforeAll, expect, test, vi } from "vitest";
import type { SandboxTransport } from "../../src/adapters/sandbox-transport.ts";
import { builtProgram } from "../sandbox.ts";
import { operable } from "./operable.ts";

beforeAll(async () => {
  await builtProgram();
}, 120_000);

type Exchange = SandboxTransport["exchange"];
const isRun = (request: Parameters<Exchange>[0]) =>
  "text" in request && request.text.includes('"op":"run"');
const commandOf = (resource: string, id: string, script: string) => ({
  resource,
  id,
  invocation: "i1",
  argv: ["sh", "-c", script],
  cwd: "/workspace",
  seconds: 600,
  maxOutputBytes: 1000,
});
const appears = (path: string) => vi.waitFor(() => expect(existsSync(path)).toBe(true), 5000);

test("the connection falls for 10 seconds in the middle of a command: the third repetition answers, and it ran once", async (t) => {
  const change: Partial<SandboxTransport> = {};
  const { resource, module, inside } = await operable(t, change);
  const { root, clock, transport } = inside;
  const asked: number[] = [];
  const begun = clock.elapsed();
  let cut: Promise<unknown> | undefined;
  change.exchange = async (request, waitSeconds) => {
    if (!isRun(request)) return await transport.exchange(request, waitSeconds);
    asked.push((clock.elapsed() - begun) / 1000);
    if (asked.length === 1) {
      cut = transport.exchange(request, waitSeconds);
      await appears(join(root, "workspace/times"));
    }
    if (clock.elapsed() - begun < 10_000) throw new Error("the connection fell");
    await writeFile(join(root, "tmp/go"), "");
    return await transport.exchange(request, waitSeconds);
  };
  const script = "echo ran >> times; until test -e /tmp/go; do sleep 0.01; done; echo passed";
  const answer = await module.sandboxOperation.run(commandOf(resource, "c42", script));
  expect(answer).toMatchObject({ kind: "finished", exitCode: 0 });
  expect(answer).toMatchObject({ stdout: new TextEncoder().encode("passed\n") });
  expect(asked).toEqual([0, 1, 6, 21]);
  expect(await readFile(join(root, "workspace/times"), "utf8")).toBe("ran\n");
  await cut;
});

test("an interruption that arrives before its command: it does not run", async (t) => {
  const change: Partial<SandboxTransport> = {};
  const { resource, module, inside } = await operable(t, change);
  const { root, transport } = inside;
  const held = Promise.withResolvers<void>();
  change.exchange = async (request, waitSeconds) => {
    if (isRun(request)) await held.promise;
    return await transport.exchange(request, waitSeconds);
  };
  const { sandboxOperation } = module;
  const ran = sandboxOperation.run(commandOf(resource, "c43", "echo ran > times"));
  expect(await sandboxOperation.interrupt({ resource, id: "c43" })).toEqual({ kind: "stopped" });
  held.resolve();
  expect(await ran).toMatchObject({ kind: "interrupted" });
  expect(existsSync(join(root, "workspace/times"))).toBe(false);
});

test("the Controller and the server fall: the interruption answers, nothing runs, and to repeat it is `lost`", async (t) => {
  const { resource, module, inside, open } = await operable(t);
  const { root, fall } = inside;
  const command = commandOf(resource, "c50", "echo ran >> times; exec sleep 600");
  const left = module.sandboxOperation.run(command);
  await appears(join(root, "workspace/times"));
  await fall();
  // The Controller fell, and nobody hears this answer.
  await left;

  const { sandboxOperation } = await open();
  expect(await sandboxOperation.interrupt({ resource, id: "c50" })).toEqual({ kind: "stopped" });
  expect(await sandboxOperation.run(command)).toEqual({ kind: "lost" });
  const look = { ...commandOf(resource, "look", ""), argv: ["pgrep", "-x", "sleep"] };
  expect(await sandboxOperation.run(look)).toMatchObject({ kind: "finished", exitCode: 1 });
  expect(await readFile(join(root, "workspace/times"), "utf8")).toBe("ran\n");
});
