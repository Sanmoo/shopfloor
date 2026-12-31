// With the real `bubblewrap`: what is proved here is what Linux does.
import { fork } from "node:child_process";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { existsSync, readFileSync } from "node:fs";
import { glob, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, onTestFinished, test, vi } from "vitest";
import { systemClock } from "@factory/shared/clock";
import type { Log } from "@factory/shared/log";
import { ZodError } from "zod";
import { agentProcesses } from "../../../src/adapters/agent-process/processes.ts";
import type {
  AgentHost,
  AgentOrder,
  AgentProcess,
  OfferedProfile,
  ProcessIdentity,
} from "../../../src/application/agent-port.ts";
import { programsIn, spaceOf } from "../../agent-space.ts";
import { type Task, testProgram } from "../../doubles/agent-task.ts";

let root: string;
let directory: string;
const log = vi.fn<Log>();
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "agent-"));
  directory = join(root, "records/execution");
  for (const folder of ["records/execution", "credentials/login", "copy", "skills/plan"]) {
    await mkdir(join(root, folder), { recursive: true });
  }
  await writeFile(join(root, "config.yaml"), "version: 1");
  await writeFile(join(root, "credentials/other"), "of another");
  await writeFile(join(root, "credentials/mcp"), "token");
  await writeFile(join(root, "credentials/login/settings.json"), "{}");
  await writeFile(join(root, "copy/AGENTS.md"), "Rules");
  await writeFile(join(root, "skills/plan/SKILL.md"), "How to plan");
});
afterEach(async () => {
  const every = agentProcesses({ directory, log });
  await every.kill("i1", null);
  // Without an identity, `unknown` may come from any other program of this user.
  await until(async () => (await every.read("i1", null)) !== "alive");
  await rm(root, { recursive: true });
  log.mockClear();
});

const agents = (changes: Parameters<typeof agentProcesses>[1] = {}) =>
  agentProcesses({ directory, log }, { program: testProgram, ...changes });

const offered = (credential: string | null): OfferedProfile => ({
  profile: {
    name: "best",
    harness: "pi",
    provider: "claude-bridge",
    model: "claude-opus-5-5",
    reasoning: "high",
    credential: "claude",
  },
  credential,
  unavailable: null,
});

function order(change: Partial<AgentOrder> = {}): AgentOrder {
  const agent = { systemPrompt: null, tools: ["bash" as const], skills: ["/workspace/skills"] };
  const server = { name: "docs", url: "http://localhost/mcp", tools: ["search"] };
  return {
    invocation: "i1",
    run: "r1",
    agent: { ...agent, name: "builder", mcp: [{ ...server, token: null }] },
    profile: offered(null),
    delegates: [
      {
        ...agent,
        name: "reviewer",
        description: "Reviews",
        mcp: [{ ...server, token: join(root, "credentials/mcp") }],
        queue: [offered(join(root, "credentials/login"))],
      },
    ],
    result: { summary: { type: "text", maxLength: 100, presence: "required" } },
    hasPullRequest: false,
    retries: 2,
    views: [
      // The same path on both sides, to compare what can be read there.
      { from: join(root, "copy"), at: join(root, "copy") },
      { from: join(root, "skills"), at: "/workspace/skills" },
    ],
    workingDirectory: join(root, "copy"),
    toolOutputs: "/workspace/tool-outputs/i1",
    session: null,
    ...change,
  };
}

/** The end of a process is real, and takes any time on a busy machine. If it never comes, the test reaches its limit. */
async function until(isSo: () => boolean | Promise<boolean>) {
  while (!(await isSo())) await systemClock.sleep(5);
}

const nobody = {} as AgentHost;
const perform = (agent: AgentProcess, task: Task) =>
  agent.turn({ kind: "correct", text: JSON.stringify(task) });

async function identityOf(agent: AgentProcess): Promise<ProcessIdentity> {
  const ready = await agent.ready;
  if (ready.kind !== "ready") throw new Error(ready.reason);
  return ready.identity;
}

test("takes two turns, ends when asked, and the machine says that it is gone", async () => {
  const agent = agents().create(order(), nobody);
  const identity = await identityOf(agent);
  expect(await agents().read("i1", identity)).toBe("alive");
  expect(await agents().read("i1", null)).toBe("alive");
  // Another Installation of the same user, with an invocation of the same name.
  const other = agentProcesses({ directory: join(root, "other"), log });
  expect(await other.read("i1", null)).not.toBe("alive");

  const task = JSON.stringify({ do: "tell-order" });
  const context = {
    kind: "first" as const,
    code: [],
    inputs: "/workspace/inputs",
    recovery: [],
    unanswered: [],
    interrupted: [],
    returned: null,
  };
  const first = await agent.turn({ kind: "begin", prompt: task, context });
  const second = await agent.turn({ kind: "correct", text: task });
  expect(first.kind).toBe("delivered");
  expect(second).toEqual(first);

  const third = perform(agent, { do: "wait" });
  agent.askToStop();
  expect(await third).toEqual({ kind: "stopped" });
  await until(async () => (await agents().read("i1", identity)) === "gone");
  expect(await agents().read("i1", null)).not.toBe("alive");
});

test("the end of a turn arrives, even behind a long message", async () => {
  const writeFile = vi.fn<AgentHost["writeFile"]>(async () => ({ kind: "written" }));
  const agent = agents().create(order(), { ...nobody, writeFile });
  const turn = perform(agent, { do: "write-and-wait", bytes: 2 * 1024 * 1024 });
  agent.askToStop();
  expect(await turn).toEqual({ kind: "stopped" });
});

test("the order has the paths that exist inside", async () => {
  const session = join(root, "earlier.jsonl");
  await writeFile(session, "the conversation");
  const agent = agents().create(order({ session: { file: session } }), nobody);

  const inside = order({ session: { file: "/sessions/activity/session.jsonl" } });
  const [delegate] = inside.delegates;
  expect(await perform(agent, { do: "tell-order" })).toEqual({
    kind: "delivered",
    output: {
      ...inside,
      delegates: [
        {
          ...delegate,
          mcp: [{ ...delegate?.mcp[0], token: "/keys/0" }],
          queue: [offered("/login")],
        },
      ],
      views: inside.views.map(({ at }) => ({ from: at, at })),
    },
  });
  const seen = await perform(agent, {
    do: "look",
    at: ["/sessions/activity/session.jsonl"],
    write: ["/sessions/activity/session.jsonl"],
  });
  expect(seen).toMatchObject({
    output: { seen: { "/sessions/activity/session.jsonl": "the conversation" } },
  });
  // The agent writes in a copy.
  expect(await readFile(session, "utf8")).toBe("the conversation");
});

/** The child that `create` started: the only one with this process as its parent. */
function outermost({ processes }: ProcessIdentity): number {
  const isChild = (pid: number) =>
    readFileSync(`/proc/${pid}/status`, "utf8").includes(`PPid:\t${process.pid}\n`);
  const [child] = processes.filter(({ pid }) => isChild(pid));
  if (child === undefined) throw new Error("it is not a child of this process");
  return child.pid;
}

test("dies with the Controller, and so does what it left behind", async () => {
  const controller = fork(join(import.meta.dirname, "../../doubles/controller-program.ts"));
  onTestFinished(() => void controller.kill("SIGKILL"));
  controller.send({ directory, order: order() });
  const [{ identity }] = await once(controller, "message");
  const space = spaceOf(identity);
  expect(programsIn(space)).toEqual(expect.arrayContaining(["bwrap", "node-MainThread", "sh"]));

  controller.kill("SIGKILL");
  await until(() => programsIn(space).length === 0);
  await until(async () => (await agents().read("i1", identity)) === "gone");
  expect(await agents().read("i1", null)).not.toBe("alive");
});

test("dies when only `bwrap` is killed, and the turn is lost", async () => {
  const agent = agents().create(order(), nobody);
  const identity = await identityOf(agent);
  await perform(agent, { do: "leave-grandchild" });
  const space = spaceOf(identity);
  expect(programsIn(space)).toContain("sh");

  const turn = perform(agent, { do: "wait" });
  process.kill(outermost(identity), "SIGKILL");
  await until(() => programsIn(space).length === 0);
  expect(await turn).toEqual({
    kind: "lost",
    text: "O processo de agente terminou com SIGKILL.",
  });
  await until(async () => (await agents().read("i1", identity)) === "gone");
});

test("sees its folders, and nothing else of the machine", async () => {
  const outside = [
    root,
    join(root, "config.yaml"),
    join(root, "credentials/other"),
    homedir(),
    `/proc/${process.pid}/comm`,
  ];
  const copied = join(root, "copy/AGENTS.md");
  const look: Task = { do: "look", at: [...outside, copied, "/login", "/keys"], write: [copied] };

  const agent = agents().create(order({ delegates: [] }), nobody);
  const inside = await perform(agent, look);
  expect(inside).toMatchObject({
    output: {
      seen: {
        // Only the way to the copy, which has the same path as outside.
        [root]: ["copy"],
        [join(root, "config.yaml")]: "ENOENT",
        [join(root, "credentials/other")]: "ENOENT",
        [homedir()]: "ENOENT",
        [`/proc/${process.pid}/comm`]: "ENOENT",
        [copied]: "Rules",
        // Nothing was granted.
        "/login": "ENOENT",
        "/keys": "ENOENT",
      },
      written: { [copied]: "EROFS" },
    },
  });

  // The same program, without `bwrap`: an attempt that was badly written would fail here too.
  const free = fork(join(import.meta.dirname, "../../doubles/agent-program.ts"));
  onTestFinished(() => void free.kill("SIGKILL"));
  free.send({ kind: "start", order: order() });
  await once(free, "message");
  free.send({ kind: "turn", message: { kind: "correct", text: JSON.stringify(look) } });
  const [{ end }] = await once(free, "message");
  for (const path of outside) expect(String(end.output.seen[path])).not.toMatch(/^E[A-Z]+$/);
  expect(end.output.written).toEqual({ [copied]: "written" });
});

test("writes in the folders of the invocation and of the run, and reads the granted ones", async () => {
  // All that there is of the machine.
  const top = "bin dev etc factory keys lib lib64 login pi proc sbin sessions tmp usr workspace";
  const settings = "ca-certificates hosts localtime nsswitch.conf resolv.conf ssl";
  const agent = agents().create(order(), nobody);
  const looked = await perform(agent, {
    do: "look",
    at: [
      "/login/settings.json",
      "/keys",
      "/keys/0",
      "/workspace/skills/plan/SKILL.md",
      "/etc/hosts",
      "/",
      "/etc",
    ],
    write: [
      "/pi/state",
      "/sessions/state",
      "/workspace/tool-outputs/i1/state",
      "/login/projects/state",
      "/login/state",
      "/tmp/state",
      "/keys/0",
      "/workspace/skills/plan/SKILL.md",
      "/factory/packages/execution/state",
      "/state",
    ],
  });

  expect(looked).toEqual({
    kind: "delivered",
    output: {
      seen: {
        "/login/settings.json": "{}",
        "/keys": ["0"],
        "/keys/0": "token",
        "/workspace/skills/plan/SKILL.md": "How to plan",
        "/etc/hosts": readFileSync("/etc/hosts", "utf8"),
        "/": top.split(" "),
        "/etc": settings.split(" ").filter((name) => existsSync(join("/etc", name))),
      },
      written: {
        "/pi/state": "written",
        "/sessions/state": "written",
        "/workspace/tool-outputs/i1/state": "written",
        "/login/projects/state": "written",
        "/login/state": "written",
        "/tmp/state": "written",
        "/keys/0": "EROFS",
        "/workspace/skills/plan/SKILL.md": "EROFS",
        "/factory/packages/execution/state": "EROFS",
        "/state": "EROFS",
      },
      variables: {
        CLAUDE_CODE_DISABLE_ATTACHMENTS: "1",
        CLAUDE_CODE_DISABLE_NONSTREAMING_FALLBACK: "1",
        CLAUDE_CODE_MAX_OUTPUT_TOKENS: "128000",
        CLAUDE_CODE_MAX_RETRIES: "0",
        CLAUDE_CONFIG_DIR: "/login",
        FACTORY_AGENT: expect.stringMatching(/^[0-9a-f]{16}\/i1$/),
        HOME: "/pi",
        LANG: "C.UTF-8",
        PATH: "/usr/bin:/bin",
        PI_CODEMODE_MAX_WORKERS: "32",
        PI_CODING_AGENT_DIR: "/pi",
        // `bwrap` always sets it.
        PWD: join(root, "copy"),
        TMPDIR: "/workspace/tool-outputs/i1",
      },
    },
  });
  const written = await Array.fromAsync(glob("**/state", { cwd: root }));
  expect(written.toSorted()).toEqual([
    "credentials/login/state",
    "records/execution/agents/i1/sessions/state",
    "records/execution/agents/i1/tool-outputs/state",
    "records/execution/harness/r1/pi/state",
    "records/execution/harness/r1/projects/state",
  ]);
});

test("gives `bwrap` no variable of the Controller, because the agent can read them", async () => {
  const identity = await identityOf(agents().create(order(), nobody));
  const variables = readFileSync(`/proc/${outermost(identity)}/environ`, "utf8").split("\0");
  // Only the names: a test that fails prints what it compared.
  expect(variables.map((variable) => variable.split("=")[0])).toEqual([
    "FACTORY_AGENT",
    "NODE_CHANNEL_FD",
    "NODE_CHANNEL_SERIALIZATION_MODE",
    "",
  ]);
});

test("a file of 8 MiB goes through the channel in both directions", async () => {
  const content = randomBytes(8 * 1024 * 1024);
  const writeFile = vi.fn<AgentHost["writeFile"]>(async () => ({ kind: "written" }));
  const host = { ...nobody, readFile: async () => ({ kind: "read", content }), writeFile };
  const agent = agents().create(order(), host as AgentHost);

  expect(await perform(agent, { do: "copy-by-host" })).toEqual({ kind: "nothing-delivered" });
  const [request] = writeFile.mock.calls[0] ?? [];
  expect(request).toMatchObject({ call: "1", path: "to" });
  expect(content.equals(request?.content ?? new Uint8Array())).toBe(true);
});

test("files that the process does not take do not pile up in the Controller", async () => {
  const content = randomBytes(1024 * 1024);
  const readFile = vi.fn<AgentHost["readFile"]>(async () => ({ kind: "read", content }));
  const asked = Promise.withResolvers<void>();
  const counted = async () => asked.resolve();
  const agent = agents().create(order(), { ...nobody, readFile, counted });
  const turn = perform(agent, { do: "ask-and-freeze", times: 50 });
  await asked.promise;
  // Enough for all of them to go out, if they did not wait.
  for (let look = 0; look < 100; look++) await new Promise((resolve) => setImmediate(resolve));
  expect(readFile).toHaveBeenCalledTimes(4);
  await agents().kill("i1", null);
  expect(await turn).toMatchObject({ kind: "lost" });
});

test("a file that fails is told once, and not by each one that waited for it", async () => {
  const readFile = vi.fn<AgentHost["readFile"]>(async () => ({ kind: "missing" }));
  readFile.mockRejectedValueOnce(new Error("disk full"));
  const host = { ...nobody, readFile, counted: async () => undefined };
  const agent = agents().create(order(), host);
  expect(await perform(agent, { do: "ask-and-freeze", times: 12 })).toMatchObject({ kind: "lost" });
  expect(log).toHaveBeenCalledOnce();
});

test("a message that nobody understands ends the process, and goes to the log", async () => {
  const agent = agents().create(order(), nobody);
  const identity = await identityOf(agent);

  expect(await perform(agent, { do: "say", message: { kind: "nonsense" } })).toEqual({
    kind: "lost",
    text: expect.stringMatching(
      /^A Factory encerrou o processo de agente: .*discriminator.*\nO processo de agente terminou com SIGKILL\.$/,
    ),
  });
  expect(log).toHaveBeenCalledExactlyOnceWith({
    code: "agent-process-failed",
    invocation: "i1",
    error: expect.any(ZodError),
  });
  await until(async () => (await agents().read("i1", identity)) === "gone");
});

test("a message with a negative cost ends the process, and is not counted", async () => {
  const counted = vi.fn<AgentHost["counted"]>(async () => undefined);
  const agent = agents().create(order(), { ...nobody, counted });
  const refund = { session: "s", id: "m1", costMicroUsd: -1, delivers: false, delegation: null };
  const message = { kind: "ask", id: 1, what: "counted", with: [refund] };
  expect(await perform(agent, { do: "say", message })).toMatchObject({
    kind: "lost",
    text: expect.stringContaining("costMicroUsd"),
  });
  expect(counted).not.toHaveBeenCalled();
});

test("a failure of the host ends the process, and goes whole to the log", async () => {
  const error = new Error("disk full");
  const host = { ...nobody, readFile: () => Promise.reject(error) };
  const agent = agents().create(order(), host);

  expect(await perform(agent, { do: "copy-by-host" })).toMatchObject({
    kind: "lost",
    text: expect.stringContaining("Error: disk full"),
  });
  expect(log).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ error }));
});

test("a process that dies in a turn loses it, with the last 64 KiB of what it complained", async () => {
  const agent = agents().create(order(), nobody);
  await identityOf(agent);
  const lost = {
    kind: "lost",
    text: `O processo de agente terminou com o código 7.\n${"x".repeat(64 * 1024 - 7)}the end`,
  };
  expect(await perform(agent, { do: "complain-and-die", bytes: 100_000 })).toEqual(lost);
  // Also a turn that nobody hears.
  expect(await perform(agent, { do: "wait" })).toEqual(lost);
});

test("does not start when the agent refuses, and says why", async () => {
  const { agent, ...others } = order();
  const refused = agents().create({ ...others, agent: { ...agent, name: "refused" } }, nobody);
  expect(await refused.ready).toEqual({ kind: "not-started", reason: "no such model" });
  await until(async () => (await agents().read("i1", null)) !== "alive");
});

test("without Claude Code, only an agent that uses it does not start, and says how to install it", async () => {
  const without = agents({ bridge: join(root, "missing") });
  const release = join(import.meta.dirname, "../../../../..");
  expect(await without.create(order(), nobody).ready).toEqual({
    kind: "not-started",
    reason: `O Claude Code não está instalado nesta Release, e o perfil \`best\` usa ele. Pare a Factory e rode \`npm ci --omit=dev\` em \`${release}\`.`,
  });
  const { profile, ...rest } = offered(null);
  const other = { ...rest, profile: { ...profile, provider: "other" } };
  expect(await without.create(order({ profile: other }), nobody).ready).toMatchObject({
    kind: "ready",
  });
});

test("does not start when the space cannot be mounted", async () => {
  const views = [{ from: join(root, "missing"), at: "/workspace/shop" }];
  expect(await agents().create(order({ views }), nobody).ready).toEqual({
    kind: "not-started",
    reason: expect.stringMatching(/terminou com o código 1\.\nbwrap: .*missing/),
  });
});

test.each([
  { what: "`bwrap` is missing", changes: { bwrap: "/missing/bwrap" }, code: "ENOENT" },
  { what: "the system refuses", changes: { program: ["x".repeat(200_000)] }, code: "E2BIG" },
])("does not start when $what", async ({ changes, code }) => {
  const agent = agents(changes).create(order(), nobody);
  const reason = expect.stringContaining(code);
  expect(await agent.ready).toEqual({ kind: "not-started", reason });
  expect(await perform(agent, { do: "wait" })).toEqual({ kind: "lost", text: reason });
  agent.askToStop();
});

test("does not start when the machine does not show the process", async () => {
  const agent = agents({ proc: join(root, "skills") }).create(order(), nobody);
  expect(await agent.ready).toEqual({
    kind: "not-started",
    reason: expect.stringContaining("O processo de agente não aparece em /proc"),
  });
});
