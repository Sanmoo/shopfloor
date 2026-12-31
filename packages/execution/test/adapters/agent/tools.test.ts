import { readdir } from "node:fs/promises";
import { join } from "node:path";
import {
  createBashToolDefinition,
  createEditToolDefinition,
  createReadToolDefinition,
  createWriteToolDefinition,
  type ExtensionFactory,
  type ToolInfo,
} from "@earendil-works/pi-coding-agent";
import { expect, test } from "vitest";
import { readyPi } from "./pi.ts";

const written = (content: Uint8Array | undefined) => content && Buffer.from(content).toString();

test("offers the four tools of Pi as they are, and bash says its deadline", async () => {
  let offered: ToolInfo[] = [];
  const look: ExtensionFactory = (api) => {
    api.on("agent_start", () => {
      offered = api.getAllTools();
    });
  };
  const { turn, folders, systemPrompts } = await readyPi({}, { extensions: [look] });
  await turn();
  // Variables that no command of the sandbox has.
  expect(systemPrompts[0]).not.toContain("PI_*");
  const pick = ({ name, description, parameters }: Omit<ToolInfo, "sourceInfo">) => ({
    name,
    description,
    parameters,
  });
  const bash = createBashToolDefinition(folders.copy);
  const description = `${bash.description} Without a timeout, the command stops after 120 seconds.`;
  const byName = new Map(offered.map((tool) => [tool.name, pick(tool)]));
  for (const tool of [
    createReadToolDefinition(folders.copy),
    createEditToolDefinition(folders.copy),
    createWriteToolDefinition(folders.copy),
    { ...bash, description },
  ]) {
    expect(byName.get(tool.name)).toEqual(pick(tool as unknown as ToolInfo));
  }
});

test("reads, edits and writes the files of the sandbox, and not the ones of the copy", async () => {
  const { use, files, folders } = await readyPi();
  const path = join(folders.copy, "src/a.ts");

  expect(await use("write", { path: "src/a.ts", content: "one\ntwo\n" })).toMatchObject({
    text: "Successfully wrote to src/a.ts",
    isError: false,
  });
  const edits = [{ oldText: "two", newText: "three" }];
  expect(await use("edit", { path: "src/a.ts", edits })).toMatchObject({ isError: false });
  expect(await use("read", { path })).toMatchObject({ text: "one\nthree\n", isError: false });

  expect(written(files.get(path))).toBe("one\nthree\n");
  expect(await readdir(folders.copy)).toEqual([]);
});

test("tells an image from its first bytes, and leaves no file behind", async () => {
  const { use, files, folders } = await readyPi();
  const image =
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
  files.set(join(folders.copy, "logo"), Buffer.from(image, "base64"));
  const { content } = await use("read", { path: "logo" });
  expect(content).toEqual([
    { type: "text", text: "Read image file logo [image/png]" },
    { type: "image", data: image, mimeType: "image/png" },
  ]);
  expect(await readdir(folders.pi)).toEqual(["claude-bridge.json", "no-login.json"]);
});

test("a missing file gives the text of Pi", async () => {
  const { use, folders } = await readyPi();
  expect(await use("read", { path: "a.ts" })).toMatchObject({
    text: `ENOENT: no such file or directory, access '${join(folders.copy, "a.ts")}'`,
    isError: true,
  });
  const edits = [{ oldText: "a", newText: "b" }];
  expect(await use("edit", { path: "a.ts", edits })).toMatchObject({
    text: "Could not edit file: a.ts. Error code: ENOENT.",
    isError: true,
  });
});

test.for([
  "The file has 8388609 bytes, and read takes up to 8388608. Use bash to see a part of it.",
  "/workspace/shop/src is a folder. Use bash to list it.",
  "The command ran, or began to, and its answer was lost. Check before you repeat it.",
  "open /workspace/shop/a.ts: permission denied",
  "The sandbox did not answer. Try again.",
])("what the Controller could not do reaches the agent as it is: %s", async (text) => {
  const { use, host, files, folders } = await readyPi();
  const failed = async () => ({ kind: "failed" as const, text });
  host.run = failed;
  host.writeFile = failed;
  files.set(join(folders.copy, "a.ts"), Buffer.from("a"));
  const edits = [{ oldText: "a", newText: "b" }];

  const expected = { text, isError: true };
  expect(await use("bash", { command: "ls" })).toMatchObject(expected);
  expect(await use("write", { path: "a.ts", content: "" })).toMatchObject(expected);
  expect(await use("edit", { path: "a.ts", edits })).toMatchObject(expected);
  host.readFile = failed;
  expect(await use("edit", { path: "a.ts", edits })).toMatchObject(expected);
  expect(await use("read", { path: "a.ts" })).toMatchObject(expected);
});

test("writes up to 1 MiB", async () => {
  const { use, files, folders } = await readyPi();
  // Two bytes each.
  const content = "é".repeat(524_288);
  expect(await use("write", { path: "a", content })).toMatchObject({ isError: false });
  expect(await use("write", { path: "b", content: `${content}x` })).toMatchObject({
    text: "The content has 1048577 bytes, and the limit is 1048576. Use bash to write it in parts.",
    isError: true,
  });
  expect([...files.keys()]).toEqual([join(folders.copy, "a")]);
});

test("runs a command of up to 131 071 bytes", async () => {
  const { use, asked } = await readyPi();
  // Two bytes each.
  const command = `${"é".repeat(65_535)}x`;
  expect(await use("bash", { command })).toMatchObject({ isError: false });
  expect(await use("bash", { command: `${command}x` })).toMatchObject({
    text: "The command has 131072 bytes, and the limit is 131071. Put the content in a file, in parts, and use the file.",
    isError: true,
  });
  expect(asked.filter((what) => what.startsWith("run"))).toHaveLength(1);
});

test("the home folder is the one of this process, and no path of the sandbox", async () => {
  const { use, files, asked, folders } = await readyPi();
  const expected = {
    text: "Use an absolute path, or one relative to the working directory.",
    isError: true,
  };
  const edits = [{ oldText: "a", newText: "b" }];
  expect(await use("read", { path: "~/a.ts" })).toMatchObject(expected);
  expect(await use("read", { path: "~" })).toMatchObject(expected);
  expect(await use("edit", { path: "~/a.ts", edits })).toMatchObject(expected);
  expect(await use("write", { path: "~/a.ts", content: "" })).toMatchObject(expected);
  expect(asked.filter((what) => /^(read|write)/.test(what))).toEqual([]);

  const beside = `${folders.pi}-of-another/a.ts`;
  files.set(beside, Buffer.from("content"));
  expect(await use("read", { path: beside })).toMatchObject({ text: "content" });
});

test("a command that fails says its output and its code", async () => {
  const { use, host } = await readyPi();
  const output = Buffer.from("2 tests failed\n");
  host.run = async () => ({ kind: "finished", exitCode: 3, output, dropped: 0 });
  expect(await use("bash", { command: "npm test" })).toMatchObject({
    text: "2 tests failed\n\n\nCommand exited with code 3",
    isError: true,
  });
});

test.for([
  {
    answer: { kind: "timed-out" as const, seconds: 90 },
    status: "Command timed out after 90 seconds",
  },
  { answer: { kind: "interrupted" as const }, status: "Command aborted" },
])("a command $answer.kind gives the text of Pi", async ({ answer, status }) => {
  const { use, host } = await readyPi();
  host.run = async () => ({ ...answer, output: Buffer.from("one test"), dropped: 0 });
  expect(await use("bash", { command: "npm test" })).toMatchObject({
    text: `one test\n\n${status}`,
    isError: true,
  });
});

test("a long output begins by what was lost, also in a script and when the command did not end well", async () => {
  const { use, host } = await readyPi();
  const answer = { output: Buffer.from("line\n".repeat(26_000)), dropped: 70_000 };
  const notice =
    "[The first 70000 bytes were dropped. To keep everything, send the output to a file.]\nline\n";
  host.run = async () => ({ kind: "finished", exitCode: 0, ...answer });
  const finished = await use("bash", { command: "npm test" });
  expect(finished.text.startsWith(notice)).toBe(true);
  expect(finished.text).toContain("[Showing lines 24001-26000 of 26000. Full output: ");
  const code = `text((await tools.bash({ command: "npm test" })).output.slice(0, ${notice.length}));`;
  const { content } = await use("codemode", { code });
  expect(content.at(-1)).toEqual({ type: "text", text: notice });
  host.run = async () => ({ kind: "timed-out", seconds: 90, ...answer });
  expect((await use("bash", { command: "npm test" })).text.startsWith(notice)).toBe(true);
});

test("a command has a deadline of more than zero seconds and up to one day", async () => {
  const { use, asked } = await readyPi();
  const refusal = { text: "timeout must be greater than 0 seconds.", isError: true };
  expect(await use("bash", { command: "a", timeout: 0 })).toMatchObject(refusal);
  expect(await use("bash", { command: "b" })).toMatchObject({ text: "done", isError: false });
  await use("bash", { command: "c", timeout: 0.2 });
  await use("bash", { command: "d", timeout: 86_401 });
  expect(asked.filter((what) => what.startsWith("run"))).toEqual([
    "run i1/2 b null",
    "run i1/3 c 1",
    "run i1/4 d 86400",
  ]);
});
