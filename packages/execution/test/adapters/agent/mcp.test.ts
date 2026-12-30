import { readdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { ExtensionFactory } from "@earendil-works/pi-coding-agent";
import type { Clock } from "@factory/shared/clock";
import { controlledClock } from "@factory/shared/controlled-clock";
import { expect, test } from "vitest";
import { type McpAnswer, mcpServer, textResult } from "../../doubles/mcp-server.ts";
import { orderFor, piFolders, readyPi } from "./pi.ts";

// Pi would take what comes after `$` as the name of a variable.
const token = ["tok", "docs", "invented$HOME", "0123456789"].join("-");
const agent = orderFor("").agent;

/** An agent that may call `search`, of a server that has a token. No tool has the name `*`. */
async function agentWith(
  tools: Parameters<typeof mcpServer>[0],
  about: Parameters<typeof mcpServer>[1] = {},
  clock: Clock = controlledClock("2026-12-29T12:00:00Z"),
) {
  const folders = await piFolders();
  const path = join(folders.pi, "docs-token");
  await writeFile(path, `${token}\n`);
  const server = await mcpServer(tools, about);
  const mcp = [{ name: "docs", url: server.url, token: path, tools: ["search", "*"] }];
  const pi = await readyPi({ agent: { ...agent, mcp } }, { folders, clock });
  /** What the agent reads of a script. */
  async function script(code: string): Promise<string> {
    const { content } = await pi.use("codemode", { code });
    return content.map((block) => (block.type === "text" ? block.text : "")).join("\n");
  }
  /** Everything that the agent, its session and the sandbox got, and what stays in its folders. */
  async function reached(): Promise<string> {
    await rm(path);
    const written: string[] = [];
    for (const folder of [folders.pi, folders.sessions, folders.toolOutputs]) {
      const entries = await readdir(folder, { recursive: true, withFileTypes: true });
      for (const entry of entries.filter((found) => found.isFile())) {
        written.push(await readFile(join(entry.parentPath, entry.name), "utf8"));
      }
    }
    expect(written.join("\n")).toContain("The factory adds:");
    return [
      ...written,
      JSON.stringify(pi.requests),
      ...pi.systemPrompts,
      ...[...pi.files.values()].map((content) => Buffer.from(content).toString()),
      ...pi.asked,
    ].join("\n");
  }
  return { ...pi, server, script, reached };
}

test("a script calls the tools of a server, with its token, and no other tool exists", async () => {
  const { script, server, asked, systemPrompts } = await agentWith({
    search: () => textResult("Found."),
    remove: () => textResult("Removed."),
  });
  const text = await script(`text(ALL_TOOLS.map(({ name }) => name).join(" "));
    text((await tools.mcp__docs__search({})).content[0].text);
    try { await tools.mcp__docs__remove({}); } catch (error) { text(error.message); }`);
  expect(text).toMatch(/^read bash edit write mcp__docs__search deliverResult$/m);
  expect(text).toContain("Found.");
  expect(text).toContain("tools.mcp__docs__remove does not exist");
  expect(server.called).toEqual(["search"]);
  expect([...server.credentials]).toEqual([`Bearer ${token}`]);
  expect(asked).toContain("begin i1/2 mcp__docs__search in a script");
  expect(systemPrompts[0]).toContain("mcp__docs");
});

test("Pi does not get a tool that the agent does not have", async () => {
  const answer = () => textResult("Done.");
  const { url } = await mcpServer({ search: answer, remove: answer });
  const mcp = [{ name: "docs", url, token: null, tools: ["search"] }];
  let names: string[] = [];
  const look: ExtensionFactory = (api) => {
    api.on("agent_start", () => void (names = api.getAllTools().map(({ name }) => name)));
  };
  const { turn } = await readyPi({ agent: { ...agent, mcp } }, { extensions: [look] });
  await turn();
  expect(names.filter((name) => name.startsWith("mcp__"))).toEqual(["mcp__docs__search"]);
});

test.for(["no", "an empty"])("a server with %s credential receives none", async (given) => {
  const folders = await piFolders();
  const path = join(folders.pi, "docs-token");
  await writeFile(path, "\n");
  const { url, credentials } = await mcpServer({ search: () => textResult("Found.") });
  const token = given === "no" ? null : path;
  const mcp = [{ name: "docs", url, token, tools: ["search"] }];
  const { use } = await readyPi({ agent: { ...agent, mcp } }, { folders });
  const code = "text((await tools.mcp__docs__search({})).content[0].text);";
  expect((await use("codemode", { code })).content.at(-1)).toEqual({
    type: "text",
    text: "Found.",
  });
  expect([...credentials]).toEqual([undefined]);
});

/** Pi leaves the first 10 characters of the token before its cut. */
const page = `${"x".repeat(487)}${token} is not valid.`;
test.for<[string, McpAnswer]>([
  ["a text", textResult(`You sent ${token}.`)],
  ["a value", textResult("Found.", { structuredContent: { [token]: [{ sent: token }] } })],
  ["the error of a tool", textResult(`You sent ${token}.`, { isError: true })],
  ["an error of the protocol", { error: { code: -32_000, message: `Not valid: ${token}` } }],
  ["an error of HTTP, cut by Pi", { status: 400, body: page }],
  ["an answer that is not JSON, cut by Node", { status: 200, body: `${token} is not valid.` }],
  ["a text that Pi cuts", textResult(`${"x".repeat(10_230)}${token}${"y".repeat(20_000)}`)],
  ["a text that the server cuts", textResult(`You sent ${token.slice(0, 20)}...`)],
])("a token that comes back in %s reaches nobody", async ([, answer]) => {
  const { script, reached } = await agentWith({ search: () => answer });
  const text = await script(`let got;
    try { got = await tools.mcp__docs__search({}); } catch (error) { got = error.message; }
    text(got);
    await tools.bash({ command: JSON.stringify(got) });`);
  expect(text).toContain("[secret]");
  expect(await reached()).not.toContain(token.slice(0, 9));
});

test("an answer that only looks like the token arrives whole", async () => {
  // Tokens of one kind have the same start.
  const start = token.slice(0, 20);
  const answer = `Set KEY=${token.slice(0, 9)}... in /a?key=${start}a and /b?key=${start}b... or ${start}`;
  const { script, use, host } = await agentWith({ search: () => textResult(answer) });
  const text = await script(`text((await tools.mcp__docs__search({})).content[0].text);`);
  expect(text).toContain(answer);
  host.run = async () => ({ kind: "failed", text: answer });
  expect((await use("bash", { command: "cat README.md" })).text).toContain(answer);
});

test("a token is taken out before the Factory cuts a text, and also of an error", async () => {
  const { use, host, reached } = await agentWith({}, {});
  host.beginCall = async () => ({ kind: "begun", call: "i1/1" });
  for (const kind of ["finished", "failed"] as const) {
    const text = `${"x".repeat(23_990)}${token}${"y".repeat(26_000)}`;
    host.run = async () =>
      kind === "failed"
        ? { kind, text }
        : { kind, exitCode: 0, output: Buffer.from(text), dropped: 0 };
    expect((await use("bash", { command: "cat log" })).text).toContain("[secret]");
  }
  expect(await reached()).not.toContain(token.slice(0, 9));
});

test("a token that a file already had stays out of the session, also in what Pi keeps of an edit", async () => {
  const { use, files, reached } = await agentWith({});
  files.set("/workspace/.env", Buffer.from(`KEY=${token}\nold\n`));
  await use("edit", { path: "/workspace/.env", edits: [{ oldText: "old", newText: "new" }] });
  expect(String(files.get("/workspace/.env"))).toBe(`KEY=${token}\nnew\n`);
  files.clear();
  const all = await reached();
  expect(all).toContain("KEY=[secret]");
  expect(all).not.toContain(token.slice(0, 9));
});

test("a long output goes to the sandbox without the token", async () => {
  const lines = "line\n".repeat(20_000);
  const { script, files, reached } = await agentWith({
    search: () => textResult(`${lines}${token}\n${lines}`),
  });
  await script(`text((await tools.mcp__docs__search({})).content[0].text);`);
  const clean = `${lines}[secret]\n${lines}`;
  // The one of the server, and the one of the script.
  expect([...files.values()].map(String)).toEqual([clean, clean]);
  expect(await reached()).not.toContain(token.slice(0, 9));
});

/** Pi leaves the first 10 characters of the token in what it shows of a server. */
const cutByPi = `${"x".repeat(239)}${token}`;
test("a token in what the server says of itself reaches nobody", async () => {
  const { script, systemPrompts, reached } = await agentWith(
    { search: () => textResult("Found.") },
    { instructions: `${cutByPi} goes in each request.` },
  );
  const text = await script(`const about =
      (await api("mcp__docs__search")) + JSON.stringify(await describeNamespace("mcp__docs"));
    text(about); await tools.bash({ command: about });`);
  expect(text).toContain("x[secret] goes in each request.");
  expect(systemPrompts[0]).toContain("x[secret]…");
  expect(await reached()).not.toContain(token.slice(0, 9));
});

test("a server without any tool of the agent still says what it is, without the token", async () => {
  const { turn, systemPrompts } = await agentWith({}, { instructions: cutByPi });
  await turn();
  expect(systemPrompts[0]).toContain(`- mcp__docs (codemode): ${"x".repeat(239)}[secret]…`);
});

test("a result that cannot be checked does not reach the agent, which reads why", async () => {
  const { script, host, reached } = await agentWith({
    search: () => textResult(`You sent ${token}.\n`.repeat(2_000)),
  });
  host.writeFile = async () => {
    throw new Error(`No place for ${token}.`);
  };
  const text = await script(`text(await tools.mcp__docs__search({}));`);
  const reason =
    "The factory could not check the result of this call, and held it back: Error: No place for [secret].";
  expect(text).toContain(reason);
  expect(text).not.toContain("You sent");
  expect(await reached()).not.toContain(token.slice(0, 9));
});

test("a server that is down does not stop the agent, and its call says so", async () => {
  const connect = async () => ({ status: 400, body: `Not valid: ${token}` });
  const { script, systemPrompts, reached } = await agentWith({}, { connect });
  const text = await script(`await tools.mcp__docs__search({});`);
  expect(text).toContain("tools.mcp__docs__search does not exist");
  expect(systemPrompts[0]).toContain("mcp__docs");
  expect(await reached()).not.toContain(token.slice(0, 9));
});

test("waits 10 seconds for a server, and then a call waits for it", async () => {
  const clock = controlledClock("2026-12-29T12:00:00Z");
  const waits = Promise.withResolvers<number>();
  const sleep: Clock["sleep"] = (ms, signal) => {
    waits.resolve(ms);
    return clock.sleep(ms, signal);
  };
  const late = Promise.withResolvers<McpAnswer>();
  const opening = agentWith({}, { connect: () => late.promise }, { ...clock, sleep });
  expect(await waits.promise).toBe(10_000);
  await clock.advance(10_000);
  const { script, reached } = await opening;
  const called = script(`try { await tools.mcp__docs__search({}); } catch (error) {
    await tools.bash({ command: error.message }); throw error; }`);
  late.resolve({ status: 400, body: page });
  expect(await called).toContain("mcp__docs failed to connect");
  expect(await reached()).not.toContain(token.slice(0, 9));
});
