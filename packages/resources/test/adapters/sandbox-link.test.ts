import { createHash, randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { runCommand } from "@factory/shared/command";
import { controlledClock } from "@factory/shared/controlled-clock";
import { beforeAll, expect, test } from "vitest";
import { createSandboxLink } from "../../src/adapters/sandbox-link.ts";
import type { SandboxTransport } from "../../src/adapters/sandbox-transport.ts";
import { builtProgram, sandbox } from "../sandbox.ts";

// The program is the real one: what these tests prove is that the two sides of the protocol agree.
beforeAll(async () => {
  await builtProgram();
}, 120_000);

const text = (content: string) => new TextEncoder().encode(content);
/** A sandbox whose server already runs. */
async function open() {
  const opened = await sandbox();
  await opened.transport.start();
  return opened;
}
const digest = (content: Uint8Array) => createHash("sha256").update(content).digest("hex");
type Sent = { op: string; waitSeconds?: number };
const sent = ({ input: [request] }: { input: unknown[] }): Sent =>
  JSON.parse((request as { text: string }).text);
const shell = (id: string, script: string) => ({
  id,
  invocation: null,
  argv: ["sh", "-c", script],
  cwd: "/workspace",
  seconds: 60,
  maxOutputBytes: 1000,
});
const finished = (stdout: string) => ({
  kind: "finished",
  exitCode: 0,
  stdout: text(stdout),
  stderr: text(""),
  omittedStdout: 0,
  omittedStderr: 0,
});

test("a command answers what it wrote, byte by byte, with its code", async () => {
  const { link } = await sandbox();
  const program = link();
  expect(await program.start()).toEqual({ kind: "started" });
  expect(await program.hello()).toEqual({ kind: "ready", version: "development", resource: "r1" });
  expect(await program.run(shell("c1", "id -u; echo $COLOR"))).toEqual(finished("1000\nblue\n"));
  expect(
    await program.run({
      ...shell("c2", "printf 'abc\\377'; echo no >&2; exit 3"),
      maxOutputBytes: 2,
    }),
  ).toEqual({
    kind: "finished",
    exitCode: 3,
    stdout: Uint8Array.of(0x63, 0xff),
    stderr: text("o\n"),
    omittedStdout: 2,
    omittedStderr: 1,
  });
});

test("the largest outputs come whole", async () => {
  const { link } = await open();
  const maxOutputBytes = 128 * 1024;
  const command = shell("c1", `printf %${maxOutputBytes}s; printf %${maxOutputBytes}s >&2`);
  const reply = await link().run({ ...command, maxOutputBytes });
  const lengths = "stdout" in reply ? [reply.stdout.length, reply.stderr.length] : reply;
  expect(lengths).toEqual([maxOutputBytes, maxOutputBytes]);
});

test("a command that did not start, one that the time ended, and one that was interrupted before it came", async () => {
  const { link } = await open();
  const program = link();
  expect(await program.run({ ...shell("c1", ""), argv: ["missing"] })).toMatchObject({
    kind: "not-started",
    detail: expect.stringContaining("not found"),
  });
  expect(await program.run({ ...shell("c2", "echo one; sleep 99"), seconds: 1 })).toEqual({
    ...finished("one\n"),
    kind: "timed-out",
    exitCode: undefined,
  });
  expect(await program.interrupt("c3")).toEqual({ kind: "stopped" });
  expect(await program.run(shell("c3", "echo late"))).toMatchObject({ kind: "interrupted" });
});

test("what a command leaves running ends with it, unless it belongs to an invocation", async () => {
  const { link, place } = await open();
  // No other process of this machine has these arguments.
  const left = (id: string) =>
    shell(id, `sh -c 'while sleep 1; do :; done' ${place}/${id} > /dev/null 2>&1 &`);
  await link().run(left("alone"));
  await link().run({ ...left("kept"), invocation: "i1" });
  const found = await runCommand({
    file: "pgrep",
    args: ["-fa", `${place}/(alone|kept)$`],
    cwd: place,
    env: {},
    timeoutSeconds: 10,
    maxOutputBytes: 10_000,
  });
  const processes = found.kind === "exited" ? Buffer.from(found.stdout).toString() : "";
  expect([processes.includes("/alone"), processes.includes("/kept")]).toEqual([false, true]);
  // The next command of the invocation finds it.
  const look = { ...shell("look", ""), invocation: "i1", argv: ["pgrep", "-f", "/kept$"] };
  expect(await link().run(look)).toMatchObject({ exitCode: 0 });
});

test("a call that fails is repeated, the same, after 1, 5 and 15 seconds, and the command runs once", async () => {
  const { link, failures, calls, root } = await open();
  failures.push("after the answer", "before it leaves", "after the answer");
  expect(await link().run(shell("c1", "echo ran | tee -a times"))).toEqual(finished("ran\n"));
  expect(calls.map(({ at }) => at)).toEqual([0, 1, 6, 21]);
  expect(new Set(calls.map(({ input }) => JSON.stringify(input))).size).toBe(1);
  expect(await readFile(join(root, "workspace/times"), "utf8")).toBe("ran\n");
});

test("the fourth failure is unreachable, also when the command ran", async () => {
  const { link, failures, calls, root } = await open();
  failures.push(...Array<"after the answer">(4).fill("after the answer"));
  const unreachable = { kind: "unreachable", detail: "the connection fell" };
  expect(await link().run(shell("c1", "echo ran >> times"))).toEqual(unreachable);
  expect(calls.length).toBe(4);
  expect(await readFile(join(root, "workspace/times"), "utf8")).toBe("ran\n");

  failures.push(...Array<"before it leaves">(4).fill("before it leaves"));
  expect(await link().start()).toEqual(unreachable);
});

test("a command that goes on past 20 seconds is asked again with 50", async () => {
  const { link, calls, transport, root } = await open();
  // The server does not wait: for it, the 20 seconds have passed.
  const exchange: SandboxTransport["exchange"] = async (request) => {
    if (calls.length === 3) await writeFile(join(root, "tmp/go"), "");
    const { text: line } = request as { text: string };
    return await transport.exchange({
      text: calls.length < 3 ? line.replace(/"waitSeconds":\d+/, '"waitSeconds":0') : line,
    });
  };
  const command = shell("c1", "until test -e /tmp/go; do sleep 0.01; done; echo end");
  expect(await link({ exchange }).run(command)).toEqual(finished("end\n"));
  expect(calls.map((call) => [call.at, sent(call).waitSeconds])).toEqual([
    [0, 20],
    [20, 50],
    [70, 50],
  ]);
});

test("a request goes in the variable up to 96 KiB, and above it in a file, which does not stay", async () => {
  const { link, calls, failures, root } = await open();
  // With this path, the line has a size that the base64 fills.
  const empty = JSON.stringify({ op: "write", path: "/workspace/file", content: "" }).length;
  const path = `/workspace/file${"_".repeat((96 * 1024 - empty) % 4)}`;
  const isFull = (line: string) => line.length === 96 * 1024;
  const content = new Uint8Array(Math.floor((96 * 1024 - empty) / 4) * 3).fill(7);
  expect(await link().write({ path, content })).toEqual({ kind: "written" });
  expect(calls.map(({ name }) => name)).toEqual(["exchange"]);
  expect(calls.map(({ input: [request] }) => request)).toEqual([
    { text: expect.toSatisfy(isFull) },
  ]);

  calls.length = 0;
  // Each repetition of the exchange writes the file again.
  failures.push("after the answer", null, "after the answer");
  expect(await link().write({ path: `${path}_`, content })).toEqual({ kind: "written" });
  const names = ["write", "write", "exchange", "write", "exchange"];
  expect(calls.map(({ name }) => name)).toEqual(names);
  expect(new Uint8Array(await readFile(join(root, `${path}_`)))).toEqual(content);
  // The first call of all left one, which nobody read.
  expect((await readdir(join(root, "factory/transfers/requests"))).length).toBe(1);
});

test("small files are read and written whole, or the sandbox says why not", async () => {
  const { link } = await open();
  const program = link();
  expect(await program.write({ path: "/workspace/new/file", content: text("não") })).toEqual({
    kind: "written",
  });
  const file = { path: "/workspace/new/file", maxBytes: 4 };
  expect(await program.read(file)).toEqual({ kind: "read", content: text("não") });
  expect(await program.read({ ...file, maxBytes: 3 })).toEqual({ kind: "too-large", bytes: 4 });
  expect(await program.read({ ...file, path: "/workspace/none" })).toEqual({ kind: "missing" });
  expect(await program.read({ ...file, path: "/workspace" })).toEqual({ kind: "not-a-file" });
  const denied = { kind: "denied", detail: expect.stringContaining("permission denied") };
  expect(await program.read({ ...file, path: "/factory/transfers/one" })).toEqual(denied);
  expect(await program.write({ path: "/factory/file", content: text("") })).toEqual(denied);
});

test("a file of 40 MiB goes in pieces and comes back the same", async () => {
  const { link, calls, place, root } = await open();
  const program = link();
  const content = randomBytes(40 * 1024 * 1024);
  await writeFile(join(place, "from"), content);
  const path = "/workspace/large";
  expect(await program.place({ from: join(place, "from"), path, seconds: 1800 })).toEqual({
    kind: "placed",
  });
  const into = join(place, "into");
  const maxBytes = content.length;
  const taken = { kind: "taken", bytes: maxBytes };
  expect(await program.take({ path, into, maxBytes, seconds: 1800 })).toEqual(taken);
  expect(digest(await readFile(into))).toBe(digest(content));
  expect(calls.filter(({ name }) => name === "write").length).toBe(2);
  expect(calls.filter(({ name }) => name === "read").length).toBe(5);

  await writeFile(join(place, "empty"), "");
  expect(await program.place({ from: join(place, "empty"), path, seconds: 60 })).toEqual({
    kind: "placed",
  });
  const empty = join(place, "empty-too");
  expect(await program.take({ path, into: empty, maxBytes: 0, seconds: 60 })).toEqual({
    kind: "taken",
    bytes: 0,
  });
  expect(await readFile(empty, "utf8")).toBe("");
  expect(await readdir(join(root, "factory/transfers"))).toEqual([]);
});

test("a folder goes in a tar, and one that is already there stays", async () => {
  const { link, place, root } = await open();
  await mkdir(join(place, "folder/sub"), { recursive: true });
  await writeFile(join(place, "folder/sub/run"), "xxx", { mode: 0o755 });
  const from = join(place, "folder.tar");
  await runCommand({
    file: "tar",
    args: ["--format=pax", "-C", join(place, "folder"), "-cf", from, "sub"],
    cwd: place,
    env: {},
    timeoutSeconds: 10,
    maxOutputBytes: 1000,
  });
  const folder = { from, path: "/workspace/inputs/one", seconds: 60 };
  expect(await link().unpack(folder)).toEqual({ kind: "placed" });
  expect(await readFile(join(root, "workspace/inputs/one/sub/run"), "utf8")).toBe("xxx");
  await writeFile(from, "not even a tar");
  expect(await link().unpack(folder)).toEqual({ kind: "placed" });
  expect(await link().unpack({ ...folder, path: "/workspace/two" })).toMatchObject({
    kind: "denied",
  });
});

test("a content that changes on the way goes again once, as another transfer", async () => {
  const { link, transport, place, root } = await open();
  const from = join(place, "from");
  const into = join(place, "into");
  await writeFile(from, "content");
  const file = { from, path: "/workspace/file", seconds: 60 };
  const changing = (times: number) => {
    let changed = 0;
    const change = (content: Uint8Array) => (changed++ < times ? text("CONTENT") : content);
    return link({
      write: (name, content) => transport.write(name, change(content)),
      read: async (name, maxBytes) => change(await transport.read(name, maxBytes)),
    });
  };
  const unreachable = { kind: "unreachable", detail: "the content changed on the way" };
  expect(await changing(2).place(file)).toEqual(unreachable);
  expect(existsSync(join(root, file.path))).toBe(false);
  expect(await changing(1).place(file)).toEqual({ kind: "placed" });

  const back = { path: file.path, into, maxBytes: 100, seconds: 60 };
  expect(await changing(2).take(back)).toEqual(unreachable);
  expect(existsSync(into)).toBe(false);
  expect(await changing(1).take(back)).toEqual({ kind: "taken", bytes: 7 });
  expect(await readFile(into, "utf8")).toBe("content");
  expect(await readdir(join(root, "factory/transfers"))).toEqual([]);
});

test("a file that does not come leaves nothing in this machine", async () => {
  const { link, place } = await open();
  await link().run(shell("c1", "echo 12345 > file"));
  const file = { path: "/workspace/file", into: join(place, "into"), maxBytes: 5, seconds: 60 };
  expect(await link().take(file)).toEqual({ kind: "too-large", bytes: 6 });
  expect(await link().take({ ...file, path: "/workspace/none" })).toEqual({ kind: "missing" });
  const read = () => Promise.reject(new Error("the disk of the provider"));
  expect(await link({ read }).take({ ...file, maxBytes: 6 })).toEqual({
    kind: "unreachable",
    detail: "the disk of the provider",
  });
  expect(existsSync(file.into)).toBe(false);

  await writeFile(file.into, "of another");
  await expect(link().take({ ...file, maxBytes: 6 })).rejects.toThrow("EEXIST");
  expect(await readFile(file.into, "utf8")).toBe("of another");
});

test("a file with another size than the sandbox said is not taken", async () => {
  const { link, place } = await sandbox();
  const split = { kind: "split", pieces: 1, bytes: 2, sha256: digest(text("abc")) };
  const forged = link({
    exchange: async () => JSON.stringify(split),
    read: async () => text("abc"),
  });
  const into = join(place, "into");
  expect(await forged.take({ path: "/file", into, maxBytes: 2, seconds: 60 })).toEqual({
    kind: "unreachable",
    detail: "the content changed on the way",
  });
  expect(existsSync(into)).toBe(false);
});

test("without contact at the end, a transfer keeps its answer, and does not wait much for it", async () => {
  const { link, transport, clock, place } = await open();
  await link().run(shell("c1", "echo 12345 > file"));
  const exchange: SandboxTransport["exchange"] = async (request) => {
    if (!JSON.stringify(request).includes("forget")) return await transport.exchange(request);
    await clock.sleep(60_000);
    throw new Error("the connection fell");
  };
  const into = join(place, "into");
  const file = { path: "/workspace/file", into, maxBytes: 6, seconds: 60 };
  expect(await link({ exchange }).take(file)).toEqual({ kind: "taken", bytes: 6 });
  expect(await readFile(into, "utf8")).toBe("12345\n");
  expect(clock.elapsed()).toBe(61_000);
});

test("a transfer whose time ends while its calls fail says the last failure", async () => {
  const { link, failures, place } = await open();
  await writeFile(join(place, "from"), "content");
  failures.push("before it leaves", "before it leaves", "before it leaves");
  const file = { from: join(place, "from"), path: "/workspace/file", seconds: 10 };
  expect(await link().place(file)).toEqual({ kind: "unreachable", detail: "the connection fell" });
});

test("past its time, a transfer is forgotten, and a late request of it does nothing", async () => {
  const { link, transport, calls, place, root } = await open();
  await writeFile(join(place, "from"), "content");
  const held: string[] = [];
  const exchange: SandboxTransport["exchange"] = async (request) => {
    const { text: line } = request as { text: string };
    if (!line.includes('"place"')) return await transport.exchange(request);
    held.push(line);
    return '{"kind":"running"}';
  };
  const file = { from: join(place, "from"), path: "/workspace/file", seconds: 100 };
  expect(await link({ exchange }).place(file)).toEqual({
    kind: "unreachable",
    detail: "the time ended",
  });
  expect(calls.filter(({ name }) => name === "exchange").map(({ at }) => at)).toEqual([
    0, 20, 70, 120,
  ]);
  expect(await transport.exchange({ text: held[0] ?? "" })).toBe('{"kind":"forgotten"}\n');
  expect(existsSync(join(root, file.path))).toBe(false);
});

test("the time of a transfer also counts between its pieces", async () => {
  const { link, transport, clock, calls, place } = await open();
  const slow = link({
    async write(name, content) {
      await transport.write(name, content);
      await clock.sleep(60_000);
    },
    async read(name, maxBytes) {
      await clock.sleep(60_000);
      return await transport.read(name, maxBytes);
    },
  });
  const from = join(place, "from");
  const path = "/workspace/file";
  await writeFile(from, new Uint8Array(33 * 1024 * 1024));
  const unreachable = { kind: "unreachable", detail: "the time ended" };
  expect(await slow.place({ from, path, seconds: 50 })).toEqual(unreachable);
  expect(await slow.place({ from, path, seconds: 1800 })).toEqual({ kind: "placed" });
  const back = { path, into: join(place, "into"), maxBytes: 33 * 1024 * 1024, seconds: 50 };
  expect(await slow.take(back)).toEqual(unreachable);
  // One piece in each one that the time ended, and both in the other.
  expect(calls.filter(({ name }) => name === "write").length).toBe(1 + 2);
  expect(calls.filter(({ name }) => name === "read").length).toBe(1);
});

test("the report of the environment contract comes whole", async () => {
  const { link } = await open();
  const report = await link().verify({ seconds: 900 });
  const items = report.kind === "report" ? report.items : [];
  expect(items.map(({ id }) => id)).toEqual(["tmp", "docker", "workspace", "shell", "bash", "git"]);
  expect(items[0]).toEqual({
    id: "tmp",
    state: "met",
    found: null,
    required: expect.any(String),
    detail: null,
  });
});

test("an error of the program is a defect", async () => {
  const { link } = await open();
  await expect(link().run({ ...shell("c1", ""), seconds: 0 })).rejects.toThrow(
    "malformed request: seconds",
  );
});

test("a sandbox that says forever that the command goes on is unreachable", async () => {
  const { link, calls } = await sandbox();
  const exchange = async () => '{"kind":"running"}';
  const unreachable = { kind: "unreachable", detail: "the time ended" };
  expect(await link({ exchange }).run(shell("c1", ""))).toEqual(unreachable);
  // Without a pause, they would not have an end.
  expect(calls.length).toBe(8);
  expect(await link({ exchange }).hello()).toEqual({ kind: "running" });
});

const reads = { kind: "read", content: "YWJj" };
const split = { kind: "split", pieces: 1, bytes: 3, sha256: "" };
const ran = { ...finished(""), stdout: "", stderr: "" };
test.each<[string, "run" | "read" | "write" | "take" | "verify", string | object]>([
  ["what is not JSON", "run", "Killed"],
  ["another answer", "run", { kind: "written" }],
  ["what is not base64", "run", { ...ran, stdout: "é" }],
  ["a count below zero", "run", { ...ran, omittedStdout: -1 }],
  ["an error without an end", "run", { kind: "error", detail: "a".repeat(100_000) }],
  ["too much", "run", { kind: "lost", more: "A".repeat(512 * 1024) }],
  ["a longer content", "read", reads],
  ["a wait that does not exist", "write", { kind: "running" }],
  ["a larger file", "take", split],
  ["more pieces", "take", { ...split, bytes: 2, pieces: 2 }],
  ["no item", "verify", { kind: "report", items: [] }],
  ["wrong items without an end", "verify", { kind: "report", items: Array(200_000).fill(0) }],
])("a sandbox that answers %s to %s is refused, in few words", async (_, name, answer) => {
  const path = "/workspace/file";
  const program = createSandboxLink(
    {
      start: async () => {},
      write: async () => {},
      read: async () => text("abc"),
      exchange: async () => (typeof answer === "string" ? answer : JSON.stringify(answer)),
    },
    controlledClock("2026-12-28T10:00:00.000Z"),
  );
  const ask = {
    run: () => program.run({ ...shell("c1", ""), maxOutputBytes: 2 }),
    read: () => program.read({ path, maxBytes: 2 }),
    write: () => program.write({ path, content: text("") }),
    take: () => program.take({ path, into: "/nowhere", maxBytes: 2, seconds: 60 }),
    verify: () => program.verify({ seconds: 60 }),
  };
  await expect(ask[name]()).rejects.toThrow(
    /^(the sandbox answered|the program of the sandbox|Unexpected).{1,600}$/s,
  );
});
