import { readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  type AssistantMessage,
  type FauxResponseFactory,
  fauxAssistantMessage,
  fauxToolCall,
  type Message,
} from "@earendil-works/pi-ai";
import type { ExtensionFactory, ToolInfo } from "@earendil-works/pi-coding-agent";
import { expect, test, vi } from "vitest";
import { mcpServer, textResult } from "../../doubles/mcp-server.ts";
import { begin, orderFor, piFolders, profileOf, readyPi } from "./pi.ts";

const reviewer = {
  ...orderFor("").agent,
  name: "reviewer",
  description: "Reviews a change",
  systemPrompt: "You review.",
  tools: ["read" as const, "bash" as const],
  queue: [profileOf({})],
};
const delegate = (prompt = "Review it.") => fauxToolCall("delegate", { agent: "reviewer", prompt });
const fails = (errorMessage: string) =>
  fauxAssistantMessage("", { stopReason: "error", errorMessage });
const textIn = (message: Message | undefined) => JSON.stringify(message?.content);

type Change = {
  queue?: (typeof reviewer)["queue"];
  change?: (pi: Awaited<ReturnType<typeof readyPi>>) => void;
};
/** An agent that delegates once. What the model answers to the one that is called, and what comes back. */
async function delegated(
  answers: readonly AssistantMessage[],
  { queue = reviewer.queue, change }: Change = {},
) {
  const pi = await readyPi({ delegates: [{ ...reviewer, queue }] });
  change?.(pi);
  const end = await pi.turn([[delegate()], ...answers]);
  expect(end).toEqual({ kind: "nothing-delivered" });
  const result = pi.requests.at(-1)?.at(-1);
  if (result?.role !== "toolResult") throw new Error("nothing came back");
  const [block] = result.content;
  return { ...pi, text: block?.type === "text" ? block.text : "", isError: result.isError };
}

test("two delegations of one message run together, and each one sees only its prompt", async () => {
  const { agent, faux, asked, counted } = await readyPi({ delegates: [reviewer] });
  const prompts = ["Review a.ts.", "Review b.ts."];
  const seen: string[] = [];
  let results: string[] = [];
  const both = Promise.withResolvers<void>();
  const answer: FauxResponseFactory = async ({ messages }) => {
    const said = messages.filter(({ role }) => role !== "system").map(textIn);
    const [first = "", ...others] = said;
    if (first.includes("Fix the bug.")) {
      results = others.slice(1);
      return others.length === 0
        ? fauxAssistantMessage(prompts.map(delegate), { stopReason: "toolUse" })
        : fauxAssistantMessage("Finished.");
    }
    seen.push(said.join());
    if (seen.length === 2) both.resolve();
    await both.promise;
    return fauxAssistantMessage(`Done: ${prompts.find((text) => first.includes(text))}`);
  };
  faux.setResponses([answer, answer, answer, answer]);
  expect(await agent.turn(begin())).toEqual({ kind: "nothing-delivered" });
  const task = (prompt: string) =>
    JSON.stringify([{ type: "text", text: `Task from the agent that called you:\n\n${prompt}` }]);
  expect(seen.toSorted()).toEqual(prompts.map(task));
  expect(results).toEqual(prompts.map((prompt) => expect.stringContaining(`"Done: ${prompt}"`)));
  // What each one spent is its own, and counts once.
  const spent = counted.map(({ delegation }) => String(delegation)).toSorted();
  expect(spent).toEqual(["d1", "d2", "null", "null"]);
  expect(asked).toEqual(expect.arrayContaining(["end d1 completed", "end d2 completed"]));
});

test("the one that is called has its own tools, servers and session, and neither delegates nor delivers", async () => {
  const folders = await piFolders();
  const token = join(folders.pi, "docs-token");
  await writeFile(token, "invented");
  const { url, credentials } = await mcpServer({ search: () => textResult("Found.") });
  const mcp = [{ name: "docs", url, token, tools: ["search"] }];
  const offered: string[] = [];
  const look: ExtensionFactory = (api) => {
    api.on("agent_start", () => void offered.push(api.getActiveTools().toSorted().join(" ")));
  };
  const { turn, requests, systemPrompts, asked, counted } = await readyPi(
    { delegates: [{ ...reviewer, mcp }] },
    { folders, extensions: [look] },
  );
  const code = "text((await tools.mcp__docs__search({})).content[0].text);";
  await turn([[delegate()], [fauxToolCall("codemode", { code })], fauxAssistantMessage("Good.")]);
  expect(offered).toEqual([
    "bash codemode delegate deliverResult edit read write",
    "bash codemode read",
  ]);
  expect(systemPrompts[1]).toMatch(/^You review\./);
  expect(textIn(requests[2]?.at(-1))).toContain("Found.");
  expect([...credentials]).toEqual(["Bearer invented"]);
  expect(asked).toEqual([
    "counted 1",
    "begin i1/1 delegate",
    "delegate d1 reviewer",
    "profile d1 undefined",
    "counted 1",
    "begin i1/2 codemode from d1",
    "begin i1/3 mcp__docs__search in a script from d1",
    "end i1/3",
    "end i1/2",
    "counted 1",
    "end d1 completed",
    "end i1/1",
    "counted 1",
  ]);
  const [name = ""] = await readdir(join(folders.sessions, "d1"));
  const session = await readFile(join(folders.sessions, "d1", name), "utf8");
  expect(counted.map((message) => session.includes(message.session))).toEqual([
    false,
    true,
    true,
    false,
  ]);
});

test("delegate names each agent that it may call", async () => {
  let offered: ToolInfo | undefined;
  const look: ExtensionFactory = (api) => {
    api.on("agent_start", () => {
      offered = api.getAllTools().find(({ name }) => name === "delegate");
    });
  };
  const tester = { ...reviewer, name: "tester", description: "Tests a change" };
  const { turn } = await readyPi({ delegates: [reviewer, tester] }, { extensions: [look] });
  await turn();
  expect(offered).toMatchObject({
    description:
      "Runs another agent on the same files, in a conversation of its own that sees only your prompt, and returns its last message. Calls made together run at the same time. Agents:\n- reviewer: Reviews a change\n- tester: Tests a change",
    parameters: {
      properties: {
        agent: { type: "string", enum: ["reviewer", "tester"] },
        prompt: { type: "string", minLength: 1 },
      },
      required: ["agent", "prompt"],
      additionalProperties: false,
    },
  });
});

test.for([
  ["overloaded_error: MARK", "the model was overloaded or did not answer"],
  [
    "out of extra usage: MARK",
    "the model asks for a paid extra that the subscription does not include",
  ],
  ["API Error: 400 MARK", "the provider refused the request"],
  ["MARK", "the model failed"],
])(
  "a model that fails with «%s» comes back as the text of its category",
  async ([error, reason]) => {
    const { text, isError, asked, requests } = await delegated([fails(error ?? "")]);
    expect({ text, isError }).toEqual({
      text: `The agent reviewer could not run: ${reason}.`,
      isError: true,
    });
    expect(JSON.stringify(requests)).not.toContain("MARK");
    expect(asked).toContain("end d1 failed");
  },
);

test("after a failure, it goes on with the profile that the Controller chooses", async () => {
  const failures: unknown[] = [];
  const { text } = await delegated([fauxAssistantMessage("Good.")], {
    queue: [profileOf({ model: "claude-other" }), profileOf({})],
    change({ host }) {
      host.nextProfile = async ({ failure }) => {
        failures.push(failure);
        return { kind: "use", index: failures.length - 1 };
      };
    },
  });
  expect(text).toBe("Good.");
  const reason = expect.stringContaining("claude-other");
  expect(failures).toEqual([null, { category: "unknown", text: reason, resetsAt: null }]);
});

test("without a profile that may run, the agent reads why", async () => {
  const { text } = await delegated([], {
    change({ host }) {
      host.nextProfile = async () => ({ kind: "over", text: "its credential is missing" });
    },
  });
  expect(text).toBe("The agent reviewer could not run: its credential is missing.");
});

test("an agent that ends without an answer is an error", async () => {
  const { text, isError, asked } = await delegated([fauxAssistantMessage(" ")]);
  expect({ text, isError }).toEqual({ text: "The agent ended without an answer.", isError: true });
  expect(asked).toContain("end d1 failed");
});

test("a delegation that the Controller refuses does not begin", async () => {
  const { text, asked } = await delegated([], {
    change({ host }) {
      host.beginDelegation = async () => ({ kind: "refused", text: "This task has to end now." });
    },
  });
  expect(text).toBe("This task has to end now.");
  expect(asked).not.toContain("profile d1 undefined");
});

test("when a quota ends, the delegation waits for the end of the invocation", async () => {
  const { agent, turn, host, asked } = await readyPi({ delegates: [reviewer] });
  const { ...usual } = host;
  const waits = Promise.withResolvers<void>();
  host.nextProfile = async (request) => {
    if (request.failure === null) return await usual.nextProfile(request);
    expect(request.failure.category).toBe("quota");
    waits.resolve();
    return await new Promise<never>(() => {});
  };
  const end = turn([[delegate()], fails("Claude quota exceeded — resets 4:00:00 AM")]);
  await waits.promise;
  await agent.stop();
  expect(await end).toEqual({ kind: "stopped" });
  expect(asked.slice(-3)).toEqual(["end d1 interrupted", "end i1/1", "counted 1"]);
});

test("asked to stop, it interrupts the one that was called, and closes it", async () => {
  const closed: string[] = [];
  const look: ExtensionFactory = (api) => {
    api.on("session_shutdown", (_, { sessionManager }) => {
      closed.push(sessionManager.getSessionDir().split("/").at(-1) ?? "");
    });
  };
  const { agent, turn, host, asked } = await readyPi(
    { delegates: [reviewer] },
    { extensions: [look] },
  );
  const { ...usual } = host;
  const runs = Promise.withResolvers<void>();
  const cancelled = Promise.withResolvers<void>();
  host.run = async (request) => {
    runs.resolve();
    await cancelled.promise;
    await usual.run(request);
    return { kind: "interrupted", output: Buffer.from(""), dropped: 0 };
  };
  host.cancelCall = async (call) => {
    await usual.cancelCall(call);
    cancelled.resolve();
  };
  const end = turn([[delegate()], [fauxToolCall("bash", { command: "npm test" })]]);
  await runs.promise;
  await agent.stop();
  expect(await end).toEqual({ kind: "stopped" });
  expect(asked.filter((what) => !what.startsWith("counted")).slice(3)).toEqual([
    "begin i1/2 bash from d1",
    "cancel i1/2",
    "run i1/2 npm test null",
    "end i1/2",
    "end d1 interrupted",
    "end i1/1",
  ]);
  expect(closed).toEqual(["d1", "activity"]);
});

test("asked to stop while the one that was called opens, it does not wait for its servers", async () => {
  const connects = Promise.withResolvers<void>();
  const connect = () => {
    connects.resolve();
    return new Promise<never>(() => {});
  };
  const { url } = await mcpServer({}, { connect });
  const mcp = [{ name: "docs", url, token: null, tools: ["search"] }];
  const { agent, turn, faux, asked } = await readyPi({ delegates: [{ ...reviewer, mcp }] });
  const end = turn([[delegate()]]);
  await connects.promise;
  await agent.stop();
  expect(await end).toEqual({ kind: "stopped" });
  expect(asked).toContain("end d1 interrupted");
  expect(faux.state.callCount).toBe(1);
});

test("a free place that comes after the end of the call is given back", async () => {
  const { turn, host, asked, agent } = await readyPi({ delegates: [reviewer] });
  const { ...usual } = host;
  const waits = Promise.withResolvers<void>();
  const place = Promise.withResolvers<void>();
  let waiting = 0;
  host.beginDelegation = async (request) => {
    waiting += 1;
    if (waiting === 2) waits.resolve();
    const isFirst = waiting === 1;
    await place.promise;
    return isFirst ? await usual.beginDelegation(request) : { kind: "refused", text: "No." };
  };
  const end = turn([[delegate(), delegate()]]);
  await waits.promise;
  await agent.stop();
  expect(await end).toEqual({ kind: "stopped" });
  place.resolve();
  await vi.waitUntil(() => asked.includes("end d1 interrupted"), { timeout: 5000 });
  expect(asked.filter((what) => what.endsWith("interrupted"))).toEqual(["end d1 interrupted"]);
});
