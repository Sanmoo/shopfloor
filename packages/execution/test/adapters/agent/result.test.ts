import { readdir } from "node:fs/promises";
import { fauxToolCall } from "@earendil-works/pi-ai";
import { expect, test } from "vitest";
import { orderFor, put, readyPi } from "./pi.ts";

const agent = { ...orderFor("").agent, tools: ["bash" as const, "readTracker" as const] };
const kinds = { text: "answered", error: "failed" } as const;
/** An agent whose tracker answers this, and what it reads of it. */
async function reading(kind: keyof typeof kinds, text: string) {
  const { host, use } = await readyPi({ agent });
  host.factoryTool = async () => ({ kind: kinds[kind], text });
  return {
    direct: () => use("readTracker", { reference: "#7" }),
    inScript: async () => {
      const code = `const { status, value, reason } = (await Promise.allSettled([tools.readTracker({ reference: "#7" })]))[0];
        text([status, (value ?? reason.message).length].join(" "));`;
      return (await use("codemode", { code })).content.at(-1);
    },
  };
}

test("a text goes whole up to 49 000 characters, and then without its middle", async () => {
  const fits = "a".repeat(49_000);
  expect((await (await reading("text", fits)).direct()).text).toBe(fits);

  const long = `${"a".repeat(24_000)}${"b".repeat(501)}${"c".repeat(24_500)}`;
  const { direct, inScript } = await reading("text", long);
  expect(await direct()).toMatchObject({
    text: `${"a".repeat(24_000)}\n[... 501 characters left out here ...]\n${"c".repeat(24_500)}`,
    isError: false,
  });
  expect(await inScript()).toEqual({ type: "text", text: "fulfilled 49001" });
});

test("the cut leaves no half of a character", async () => {
  const { direct } = await reading("text", "🛠".repeat(30_001).slice(1));
  expect((await direct()).text.isWellFormed()).toBe(true);
});

test("an error of more than 10 000 characters is not marked as one", async () => {
  const short = await reading("error", "e".repeat(10_000));
  expect((await short.direct()).isError).toBe(true);
  const { direct, inScript } = await reading("error", "e".repeat(10_001));
  expect(await direct()).toMatchObject({ text: "e".repeat(10_001), isError: false });
  expect(await inScript()).toEqual({ type: "text", text: "rejected 10001" });
});

test("a long output is in the sandbox, whole, before the agent reads about it", async () => {
  const { use, host, files, asked, folders } = await readyPi();
  const { toolOutputs } = folders;
  // Of another command, not whole yet, and of Claude Code.
  await put(toolOutputs, { "pi-bash-other.log": "li", "claude/a.txt": "a" });
  const output = Buffer.from(`${"line\n".repeat(20_000)}See ${toolOutputs}/claude`);
  host.run = async () => ({ kind: "finished", exitCode: 0, output, dropped: 0 });
  const { text } = await use("bash", { command: "npm test" });
  const [path = ""] = files.keys();
  expect(text).toContain(`Full output: ${path}]`);
  expect(files).toEqual(new Map([[path, output]]));
  expect(asked.slice(1, 4)).toEqual(["begin i1/1 bash", `write i1/1 ${path}`, "end i1/1"]);
  expect(await readdir(toolOutputs)).toEqual(["claude", "pi-bash-other.log"]);
});

test("the same for each call of a script, and for what the script says", async () => {
  const { use, host, files } = await readyPi();
  const output = Buffer.from("line\n".repeat(20_000));
  host.run = async () => ({ kind: "finished", exitCode: 1, output, dropped: 0 });
  const code = `try { await tools.bash({ command: "npm test" }); } catch {} text("a".repeat(1_048_576));`;
  const { content } = await use("codemode", { code });
  const [ofBash = "", ofScript = ""] = files.keys();
  expect(files.get(ofBash)).toEqual(output);
  expect(files.get(ofScript)).toHaveLength(1_048_576);
  expect(content.at(-1)).toMatchObject({ text: expect.stringContaining(ofScript) });
});

test("an output of more than 1 MiB does not go to the sandbox", async () => {
  const { use, files, folders } = await readyPi();
  const { content } = await use("codemode", { code: `text("a".repeat(1_048_577));` });
  expect(content.at(-1)).toMatchObject({ text: expect.stringContaining("Full output: ") });
  expect(files.size).toBe(0);
  // Nor does it stay in this machine, where nobody took a token out of it.
  expect(await readdir(folders.toolOutputs)).toEqual([]);
});

test("a script shows its images, also when its text is cut", async () => {
  const image =
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
  const { turn, requests, files } = await readyPi();
  const code = `// @options: {"max_output_tokens": 100000}\ntext("a".repeat(60_000)); image("data:image/png;base64,${image}");`;
  await turn([[fauxToolCall("codemode", { code })]]);
  expect(requests[1]?.at(-1)).toMatchObject({
    content: [
      { type: "text", text: expect.stringContaining(" characters left out here ") },
      { type: "image", data: image },
    ],
  });
  expect([...files.values()]).toEqual([Buffer.from(image, "base64")]);
});
