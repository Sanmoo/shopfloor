import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { readdir, readFile, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { beforeAll, expect, test } from "vitest";
import type { SandboxTransport } from "../../src/adapters/sandbox-transport.ts";
import { temporaryFolder } from "../folder.ts";
import { builtProgram } from "../sandbox.ts";
import { operable } from "./operable.ts";

beforeAll(async () => {
  await builtProgram();
}, 120_000);

const text = (content: string) => new TextEncoder().encode(content);
const commandOf = (resource: string, script: string) => ({
  resource,
  id: "c1",
  invocation: null,
  argv: ["sh", "-c", script],
  cwd: "/workspace",
  seconds: 60,
  maxOutputBytes: 3,
});

const sha256 = createHash("sha256").update("abc").digest("hex");
const split = { kind: "split", pieces: 1, bytes: 3, sha256, name: "../../evil", path: "/evil" };
const tooMuch = "the sandbox answered more than was asked";

test.for<{ what: string; reply: object; piece: string; answer: string }>([
  { what: "more bytes than were asked", reply: { bytes: 101 }, piece: "abc", answer: tooMuch },
  { what: "another content", reply: {}, piece: "abd", answer: "unreachable" },
])("a sandbox that says $what gives no file", async ({ reply, piece, answer }, t) => {
  const change: Partial<SandboxTransport> = {};
  const { module, resource, directory } = await operable(t, change);
  const folder = await temporaryFolder(t);
  const into = join(folder, "into");
  const file = { resource, path: "/file", into, maxBytes: 100, seconds: 60 };
  change.exchange = async () => JSON.stringify({ ...split, ...reply });
  change.read = async () => text(piece);
  const taken = await module.sandboxOperation.takeFile(file).then(
    ({ kind }) => kind,
    ({ message }: Error) => message,
  );
  expect(taken).toContain(answer);
  expect(await readdir(folder)).toEqual([]);

  // What it says beyond what was asked has no effect: the file has the name that was asked for, and is like any other of this machine.
  change.exchange = async () => JSON.stringify(split);
  change.read = async () => text("abc");
  expect(await module.sandboxOperation.takeFile(file)).toEqual({ kind: "taken", bytes: 3 });
  expect(await readdir(folder)).toEqual(["into"]);
  expect(await readdir(directory)).toEqual(["transfers"]);
  expect(await readFile(into, "utf8")).toBe("abc");
  const { mode, nlink } = await stat(into);
  expect([mode & 0o7777, nlink]).toEqual([0o600, 1]);
});

test("a path, or a link, that leads out of the sandbox stays inside it", async (t) => {
  const { module, resource, inside } = await operable(t);
  const { sandboxOperation } = module;
  await writeFile(join(inside.place, "secret"), "of this machine");
  const link = "ln -s /../secret absolute; ln -s ../../secret relative; mkfifo pipe";
  await sandboxOperation.run(commandOf(resource, link));
  const folder = await temporaryFolder(t);
  const out = ["/../secret", "/workspace/../../secret", "/workspace/absolute"];
  for (const path of [...out, "/workspace/relative"]) {
    const into = join(folder, "into");
    const file = { resource, path, into, maxBytes: 100, seconds: 60 };
    expect(await sandboxOperation.takeFile(file)).toEqual({ kind: "missing" });
    expect(await sandboxOperation.readFile(file)).toEqual({ kind: "missing" });
  }
  const pipe = { resource, path: "/workspace/pipe", maxBytes: 100 };
  expect(await sandboxOperation.readFile(pipe)).toEqual({ kind: "not-a-file" });
  await writeFile(join(folder, "from"), "changed");
  const from = join(folder, "from");
  await sandboxOperation.putFile({ resource, from, to: "/../../secret", seconds: 60 });
  await sandboxOperation.writeFile({ resource, path: "/../secret", content: text("changed") });
  expect(await readFile(join(inside.place, "secret"), "utf8")).toBe("of this machine");
});

test("the text of a refusal is one short line, and an output larger than was asked is a defect", async (t) => {
  const change: Partial<SandboxTransport> = {};
  const { module, resource } = await operable(t, change);
  const { sandboxOperation } = module;
  const says = (reply: object) => void (change.exchange = async () => JSON.stringify(reply));
  const detail = `\n\u001B[2Jone\r\n‮two ${"x".repeat(1000)}`;
  const line = ` [2Jone two ${"x".repeat(1000)}`.trim().slice(0, 500);
  says({ kind: "denied", detail });
  const path = "/workspace/file";
  const denied = { kind: "denied", detail: line };
  expect(await sandboxOperation.readFile({ resource, path, maxBytes: 100 })).toEqual(denied);
  says({ kind: "not-started", detail });
  const command = commandOf(resource, "");
  expect(await sandboxOperation.run(command)).toEqual({ kind: "not-started", detail: line });

  const output = { stdout: "", stderr: "", omittedStdout: 0, omittedStderr: 0 };
  for (const name of ["stdout", "stderr"]) {
    says({ kind: "timed-out", ...output, [name]: text("four").toBase64() });
    await expect(sandboxOperation.run(command)).rejects.toThrow(tooMuch);
  }
});

test("past its time a file does not appear, on either side", async (t) => {
  const change: Partial<SandboxTransport> = {};
  const { module, resource, inside, logged } = await operable(t, change);
  const { transport, clock, root } = inside;
  const folder = await temporaryFolder(t);
  await writeFile(join(folder, "from"), "content");
  const { sandboxOperation } = module;
  // Two pieces, and the time ends between them.
  await sandboxOperation.run(commandOf(resource, "head -c 9000000 /dev/zero > large"));
  change.write = async (name, content) => {
    await transport.write(name, content);
    await clock.sleep(61_000);
  };
  change.read = async (name, maxBytes) => {
    await clock.sleep(61_000);
    return await transport.read(name, maxBytes);
  };
  const unreachable = { kind: "unreachable" };
  const from = join(folder, "from");
  const put = { resource, from, to: "/workspace/file", seconds: 60 };
  expect(await sandboxOperation.putFile(put)).toEqual(unreachable);
  const large = { resource, path: "/workspace/large", maxBytes: 9_000_000, seconds: 60 };
  expect(await sandboxOperation.takeFile({ ...large, into: join(folder, "into") })).toEqual(
    unreachable,
  );
  expect(await readdir(folder)).toEqual(["from"]);
  expect(existsSync(join(root, "workspace/file"))).toBe(false);
  expect(logged).toEqual([
    { code: "sandbox-silent", resource, detail: "the time ended" },
    { code: "sandbox-silent", resource, detail: "the time ended" },
  ]);
});
