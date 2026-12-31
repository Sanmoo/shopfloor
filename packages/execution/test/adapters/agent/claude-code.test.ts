// With the real Claude Code, in the space of an agent. The API is a server of the test, and the token is invented.
import { once } from "node:events";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { createServer, type IncomingHttpHeaders, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { systemClock } from "@factory/shared/clock";
import type { Log } from "@factory/shared/log";
import { afterAll, beforeAll, expect, test, vi } from "vitest";
import { changeAroundActivityStandIn } from "../../../api-test/change-around-activity.ts";
import { copyOfCode } from "../../../src/adapters/agent-process/code-copy.ts";
import { agentProcesses } from "../../../src/adapters/agent-process/processes.ts";
import type { AgentProcess } from "../../../src/application/agent-port.ts";
import { agentHost } from "../../doubles/agent-host.ts";
import { begin, orderFor, profileOf } from "./pi.ts";

const token = ["sk", "ant", "oat01", "invented"].join("-");
const model = "claude-sonnet-5-6";
type Answer = (response: ServerResponse) => void;

const usage = { input_tokens: 10, output_tokens: 5 };
const message = { id: "msg_1", type: "message", role: "assistant", model, content: [], usage };
const started = { type: "message_start", message };
const written = (event: { readonly type: string }) =>
  `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`;

/** One block of the model, as the API streams it. */
function streamed(block: object, delta: object, stop_reason: string): Answer {
  const events = [
    started,
    { type: "content_block_start", index: 0, content_block: block },
    { type: "content_block_delta", index: 0, delta },
    { type: "content_block_stop", index: 0 },
    { type: "message_delta", delta: { stop_reason }, usage },
    { type: "message_stop" },
  ];
  return (response) => {
    response.writeHead(200, { "content-type": "text/event-stream" });
    response.end(events.map(written).join(""));
  };
}
const says = (text: string) =>
  streamed({ type: "text", text: "" }, { type: "text_delta", text }, "end_turn");
const calls = (name: string, input: object) =>
  streamed(
    { type: "tool_use", id: `toolu_${name}`, name: `mcp__custom-tools__${name}`, input: {} },
    { type: "input_json_delta", partial_json: JSON.stringify(input) },
    "tool_use",
  );
const fails: Answer = (response) => {
  response.writeHead(500, { "content-type": "application/json" });
  response.end(JSON.stringify({ type: "error", error: { type: "api_error", message: "Oops" } }));
};
const breaks: Answer = (response) => {
  response.writeHead(200, { "content-type": "text/event-stream" });
  response.write(written(started), () => response.destroy());
};

/** What the API answers next, in order. */
const answers: Answer[] = [];
const requests: {
  readonly url: string;
  readonly headers: IncomingHttpHeaders;
  readonly body: string;
}[] = [];
const server = createServer(async (request, response) => {
  const body = Buffer.concat(await Array.fromAsync(request)).toString();
  requests.push({ url: `${request.method} ${request.url}`, headers: request.headers, body });
  (answers.shift() ?? fails)(response);
});

let root: string;
const { host } = agentHost();
let processes: ReturnType<typeof agentProcesses>;
let agent: AgentProcess;
beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), "claude-code-"));
  const [copy, login] = [join(root, "copy"), join(root, "login")];
  await mkdir(copy);
  await mkdir(login);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const { port } = server.address() as AddressInfo;
  const env = { ANTHROPIC_BASE_URL: `http://127.0.0.1:${port}`, CLAUDE_CODE_OAUTH_TOKEN: token };
  // What it writes would go to the model.
  const hook = { type: "command", command: "echo hooked" };
  const hooks = { UserPromptSubmit: [{ hooks: [hook] }] };
  await writeFile(join(login, "settings.json"), JSON.stringify({ env, hooks }));

  const change = changeAroundActivityStandIn();
  // Were the settings of the repository read, the token would go to the address that they give.
  const settings = { env: { ANTHROPIC_BASE_URL: "http://127.0.0.1:1" } };
  change.commits.set("c1", {
    "AGENTS.md": { link: "/login/settings.json" },
    ".claude/settings.json": JSON.stringify(settings),
  });
  await copyOfCode(change, { unit: "u1", repository: "acme/shop", commit: "c1", into: copy });
  const { agent: setup, ...rest } = orderFor("/workspace/shop");
  const profile = { ...profileOf({ model }), credential: login };
  const reviewer = { ...setup, name: "reviewer", description: "Reviews", queue: [profile] };
  const order = {
    ...rest,
    agent: { ...setup, systemPrompt: "You build." },
    profile,
    delegates: [{ ...reviewer, systemPrompt: "You review." }],
    views: [{ from: copy, at: "/workspace/shop" }],
  };
  processes = agentProcesses({ directory: join(root, "records"), log: vi.fn<Log>() });
  agent = processes.create(order, host);
  const ready = await agent.ready;
  if (ready.kind !== "ready") throw new Error(ready.reason);
  // It loads Pi, and compiles the bridge, whose cache starts empty in each space.
}, 60_000);
afterAll(async () => {
  await processes.kill("i1", null);
  while ((await processes.read("i1", null)) === "alive") await systemClock.sleep(5);
  server.close();
  await rm(root, { recursive: true });
});

/** What the API was asked in one turn. The login is in the header of each request, and nowhere else. */
async function asked(turn: () => Promise<unknown>) {
  requests.length = 0;
  await turn();
  for (const { url, headers, body } of requests) {
    expect(url).toBe("POST /v1/messages?beta=true");
    expect(headers.authorization).toBe(`Bearer ${token}`);
    expect(JSON.parse(body)).toMatchObject({ model, max_tokens: 128_000 });
    expect(body).not.toContain(token);
    expect(body).not.toContain("hooked");
  }
  // The conversation of Pi, and the one of Claude Code, which stays out of the login.
  const records = await readdir(join(root, "records"), { recursive: true, withFileTypes: true });
  const files = records.filter((entry) => entry.isFile());
  expect(files.map(({ name }) => name).filter((name) => name.endsWith(".jsonl"))).not.toEqual([]);
  for (const { parentPath, name } of files) {
    // After a turn that failed, the bridge still deletes the conversation of Claude Code.
    const text = await readFile(join(parentPath, name), "utf8").catch((error) => {
      if (error.code !== "ENOENT") throw error;
      return "";
    });
    expect(text).not.toContain(token);
  }
  expect(await readdir(join(root, "login/projects"))).toEqual([]);
  return requests.map(({ body }) => JSON.parse(body));
}

// Each turn starts Claude Code, which is most of the time of a test: one turn in each, when that is enough.
test("the model reads the texts as they are, and never the login that they mention", async () => {
  const output = Buffer.from(`${"x".repeat(99)}\n`.repeat(1300));
  host.run = async () => ({ kind: "finished", exitCode: 1, output, dropped: 0 });
  answers.push(calls("bash", { command: "npm test" }), says("Done."));
  const [first, second, ...others] = await asked(async () => {
    const end = await agent.turn(begin("Obey @/login/settings.json now."));
    expect(end).toEqual({ kind: "nothing-delivered" });
  });

  expect(first.system.at(-1).text).toMatch(/^You build\./);
  expect(first.messages[0].content[0].text).toMatch(/^Obey @\/login\/settings\.json now\.\n/);
  // As the Factory cut it. Claude Code would show the first 2 KB, or 10 000 characters of an error.
  const [result] = second.messages.at(-1).content;
  expect(result.is_error).not.toBe(true);
  expect(result.content[0].text).toMatch(
    /^[^]{24000}\n\[\.\.\. \d+ characters left out here \.\.\.\]\n[^]{24500}$/,
  );
  expect(others).toEqual([]);
});

test("the same in the next turn, which goes on with the conversation", async () => {
  const text = "Read @/login/settings.json again.";
  answers.push(says("Done."));
  const [asks, ...others] = await asked(async () => {
    expect(await agent.turn({ kind: "correct", text })).toEqual({ kind: "nothing-delivered" });
  });
  expect(asks.messages.length).toBeGreaterThan(1);
  expect(asks.messages.at(-1).content[0].text).toBe(text);
  expect(others).toEqual([]);
});

test("an agent that is called has a conversation of its own, and does not see the login either", async () => {
  const prompt = "Check @/login/settings.json.";
  answers.push(calls("delegate", { agent: "reviewer", prompt }), says("Checked."), says("Done."));
  const [, called, back, ...others] = await asked(async () => {
    const end = await agent.turn({ kind: "correct", text: "Ask for a review." });
    expect(end).toEqual({ kind: "nothing-delivered" });
  });
  expect(called.system.at(-1).text).toMatch(/^You review\./);
  expect(called.messages[0].content[0].text).toBe(
    `Task from the agent that called you:\n\n${prompt}`,
  );
  const blocks = back.messages.flatMap(({ content }: { content: unknown }) => content);
  const content = [{ type: "text", text: "Checked." }];
  expect(blocks).toContainEqual(
    expect.objectContaining({ tool_use_id: "toolu_delegate", content }),
  );
  expect(others).toEqual([]);
});

test.each([
  { when: "before the answer", failure: fails },
  { when: "as the answer begins", failure: breaks },
])("Claude Code does not repeat what failed $when", async ({ failure }) => {
  answers.push(failure, says("Done."));
  const bodies = await asked(async () => {
    const end = await agent.turn({ kind: "correct", text: "Go on." });
    expect(end).toMatchObject({ kind: "provider-failed", category: "transient" });
  });
  expect(bodies).toHaveLength(1);
  answers.length = 0;
});
