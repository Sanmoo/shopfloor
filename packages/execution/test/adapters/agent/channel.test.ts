// Another process runs this side in production, and there the coverage does not see it.
import type { ChildProcess } from "node:child_process";
import { EventEmitter } from "node:events";
import { expect, test, vi } from "vitest";
import { converse } from "../../../src/adapters/agent-process/channel.ts";
import { type Agent, openChannel, type Port } from "../../../src/adapters/agent/channel.ts";
import type { AgentHost, AgentOrder, TurnMessage } from "../../../src/application/agent-port.ts";

const order: AgentOrder = {
  invocation: "i1",
  run: "r1",
  agent: { name: "builder", systemPrompt: "Build", tools: ["read"], skills: [], mcp: [] },
  profile: {
    profile: {
      name: "best",
      harness: "pi",
      provider: "claude-bridge",
      model: "claude-opus-5-5",
      reasoning: "high",
      credential: "claude",
    },
    credential: null,
    unavailable: { advances: true, fact: { code: "not-provisioned", text: "Sem credencial." } },
  },
  delegates: [],
  result: { problems: { type: "alerts", presence: "optional" } },
  hasPullRequest: true,
  retries: 0,
  views: [],
  workingDirectory: "/workspace/shop",
  toolOutputs: "/workspace/tool-outputs/i1",
  session: null,
};

/** The two sides, joined by a channel that only carries JSON. */
function join(host: Partial<AgentHost>, open: Parameters<typeof openChannel>[1]) {
  const child = new EventEmitter();
  const port = new EventEmitter();
  const events: string[] = [];
  const carry = (target: EventEmitter) => (message: unknown, sent?: () => void) => {
    events.push((message as { kind: string }).kind);
    const text = JSON.stringify(message);
    queueMicrotask(() => target.emit("message", JSON.parse(text)));
    sent?.();
  };
  const end = (name: string) => () => void events.push(name);
  openChannel(
    Object.assign(port, {
      send: carry(child),
      disconnect: end("disconnect"),
      exit: end("exit"),
    }) as Port,
    open,
  );
  const identity = { boot: "b1", processes: [{ pid: 10, startedAt: "777" }] };
  const process = converse(
    Object.assign(child, { connected: true, send: carry(port) }) as unknown as ChildProcess,
    order,
    host as AgentHost,
    {
      identify: () => identity,
      report: (error) => {
        throw error;
      },
    },
  );
  return { process, port, events, identity };
}

const idle: Agent = { turn: async () => ({ kind: "nothing-delivered" }), stop: async () => {} };

test("opens the agent with the order, and takes each turn", async () => {
  const open = vi.fn<Parameters<typeof openChannel>[1]>();
  const turn = vi.fn<Agent["turn"]>(async () => ({
    kind: "provider-failed",
    category: "quota",
    text: "Claude quota exceeded",
    resetsAt: "2026-12-24T19:00:00.000Z",
  }));
  open.mockResolvedValue({ ...idle, kind: "ready", turn });
  const { process, identity } = join({}, open);

  expect(await process.ready).toEqual({ kind: "ready", identity });
  expect(open).toHaveBeenCalledExactlyOnceWith(order, expect.anything());
  const message: TurnMessage = {
    kind: "begin",
    prompt: "Do it",
    context: {
      kind: "resumed",
      code: [{ repository: "acme/shop", path: "/workspace/shop", commit: "abc" }],
      inputs: "/workspace/inputs/1",
      recovery: [{ code: "sandbox-changed", text: "The sandbox is another one." }],
      unanswered: [{ tool: "bash" }],
      interrupted: [{ agent: "reviewer" }],
      returned: "Fix it",
    },
  };
  expect(await process.turn(message)).toEqual(await turn.mock.results[0]?.value);
  expect(turn).toHaveBeenCalledExactlyOnceWith(message);
});

test("an agent that cannot start says why, and closes the channel", async () => {
  const refused = { kind: "not-started" as const, reason: "no such model" };
  const { process, events } = join({}, async () => refused);
  expect(await process.ready).toEqual(refused);
  expect(events).toEqual(["start", "not-started", "disconnect"]);
});

test("when asked to stop, closes the channel only after the agent and its turn", async () => {
  const turn = Promise.withResolvers<{ kind: "stopped" }>();
  const { process, events } = join({}, async () => ({
    kind: "ready",
    turn: () => turn.promise,
    stop: async () => {
      events.push("stopping");
      setTimeout(() => turn.resolve({ kind: "stopped" }));
    },
  }));
  const end = process.turn({ kind: "correct", text: "Again" });
  process.askToStop();
  expect(await end).toEqual({ kind: "stopped" });
  await vi.waitFor(() => expect(events).toContain("disconnect"));
  expect(events.slice(-3)).toEqual(["stopping", "turn-ended", "disconnect"]);
});

test("ends at once when the channel closes", () => {
  const { port, events } = join({}, async () => ({ ...idle, kind: "ready" }));
  port.emit("disconnect");
  expect(events).toEqual(["start", "exit"]);
});

test("a message that this side does not understand ends the process, which nobody catches", async () => {
  let receive: (message: unknown) => unknown = () => undefined;
  const port = {
    on: (event: string, listener: typeof receive) => {
      if (event === "message") receive = listener;
    },
  };
  openChannel(port as Port, async () => ({ ...idle, kind: "ready" }));
  await expect(receive({ kind: "nonsense" })).rejects.toThrow("discriminator");
});

test("does not start when the system has no more files to open", async () => {
  // Then Node gives a process without a channel, and tells the error later.
  const child = new EventEmitter();
  const process = converse(child as ChildProcess, order, {} as AgentHost, {
    identify: vi.fn<() => never>(),
    report: vi.fn<() => void>(),
  });
  child.emit("error", new Error("spawn EMFILE"));
  expect(await process.ready).toEqual({ kind: "not-started", reason: "Error: spawn EMFILE" });
});

const output = Uint8Array.of(0xff, 0, 0x0a);
const failed = { kind: "failed", text: "The sandbox did not answer. Try again." } as const;
const refused = { kind: "refused", text: "Not now" } as const;
type Example = {
  [What in keyof AgentHost]: {
    readonly what: What;
    readonly request: Parameters<AgentHost[What]>[0];
    readonly answers: Awaited<ReturnType<AgentHost[What]>>[];
  };
}[keyof AgentHost];
const examples: Example[] = [
  {
    what: "beginCall",
    request: { tool: "bash", delegation: "d1", inScript: true },
    answers: [{ kind: "begun", call: "i1/1" }, refused],
  },
  { what: "endCall", request: "i1/1", answers: [undefined] },
  {
    what: "run",
    request: { call: "i1/1", command: "npm test", seconds: null },
    answers: [
      { kind: "finished", exitCode: 1, output, dropped: 3 },
      { kind: "timed-out", seconds: 120, output, dropped: 0 },
      { kind: "interrupted", output, dropped: 0 },
      failed,
    ],
  },
  {
    what: "readFile",
    request: { call: "i1/1", path: "a.txt" },
    answers: [{ kind: "read", content: output }, { kind: "missing" }, failed],
  },
  {
    what: "writeFile",
    request: { call: "i1/1", path: "a.txt", content: output },
    answers: [{ kind: "written" }, failed],
  },
  {
    what: "factoryTool",
    request: { call: "i1/1", tool: "readTracker", input: { reference: "#1", offset: 0 } },
    answers: [{ kind: "answered", text: "Issue 1" }, failed],
  },
  { what: "cancelCall", request: "i1/1", answers: [undefined] },
  {
    what: "counted",
    request: [{ session: "s1", id: "m1", costMicroUsd: null, delivers: false, delegation: null }],
    answers: [undefined],
  },
  {
    what: "beginDelegation",
    request: { agent: "reviewer" },
    answers: [{ kind: "begun", delegation: "d1" }, refused],
  },
  {
    what: "nextProfile",
    request: { delegation: "d1", failure: { category: "quota", text: "over", resetsAt: null } },
    answers: [
      { kind: "use", index: 1 },
      { kind: "over", text: "No model answered" },
    ],
  },
  {
    what: "endDelegation",
    request: { delegation: "d1", outcome: "interrupted" },
    answers: [undefined],
  },
];

test.each(examples)("the agent asks $what, and gets each answer", async (example) => {
  const { what, request, answers } = example;
  const act = vi.fn<(request: unknown) => Promise<unknown>>();
  for (const answer of answers) act.mockResolvedValueOnce(answer);
  const got: unknown[] = [];
  const { process } = join({ [what]: act }, async (_, host) => {
    const ask = host[what] as (request: unknown) => Promise<unknown>;
    // Two at the same time: each one gets its own answer.
    got.push(...(await Promise.all(answers.map(() => ask(request)))));
    return { ...idle, kind: "ready" };
  });
  await process.ready;
  expect(got.map(plain)).toEqual(answers);
  expect(act.mock.calls.map(([received]) => plain(received))).toEqual(answers.map(() => request));
});

/** What comes from the channel is a `Buffer`, which is a `Uint8Array` with another name. */
const plain = (value: unknown): unknown =>
  value !== null && typeof value === "object" && !Array.isArray(value)
    ? Object.fromEntries(
        Object.entries(value).map(([name, field]) => [
          name,
          field instanceof Uint8Array ? new Uint8Array(field) : field,
        ]),
      )
    : value;
