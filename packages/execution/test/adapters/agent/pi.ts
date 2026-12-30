// Opens the real Pi in this process, with its own faux provider and folders of the test.
import { mkdir, mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import {
  type AssistantMessage,
  type FauxContentBlock,
  fauxAssistantMessage,
  fauxProvider,
  fauxToolCall,
  getCurrentSystemPrompt,
  type Message,
  type ToolCall,
} from "@earendil-works/pi-ai";
import { type ExtensionFactory, getAgentDir } from "@earendil-works/pi-coding-agent";
import type { Clock } from "@factory/shared/clock";
import { controlledClock } from "@factory/shared/controlled-clock";
import { onTestFinished, vi } from "vitest";
import { openAgent } from "../../../src/adapters/agent/open.ts";
import type {
  AgentOrder,
  InvocationContext,
  TurnMessage,
} from "../../../src/application/agent-port.ts";
import { agentHost } from "../../doubles/agent-host.ts";

export async function piFolders() {
  const root = await realpath(await mkdtemp(join(tmpdir(), "pi-")));
  onTestFinished(() => rm(root, { recursive: true }));
  const folders = {
    pi: join(root, "home"),
    sessions: join(root, "sessions"),
    /** The working directory. */
    copy: join(root, "copy"),
    skills: join(root, "skills"),
    toolOutputs: join(root, "tool-outputs"),
  };
  for (const folder of Object.values(folders)) await mkdir(folder);
  // As in its own space, Pi sees nothing of the person who runs the tests: no folder and no login.
  const path = process.env["PATH"];
  for (const name of Object.keys(process.env)) vi.stubEnv(name, undefined);
  onTestFinished(() => void vi.unstubAllEnvs());
  const own = {
    PATH: path,
    HOME: folders.pi,
    PI_CODING_AGENT_DIR: folders.pi,
    TMPDIR: folders.toolOutputs,
  };
  for (const [name, value] of Object.entries(own)) vi.stubEnv(name, value);
  // The process begins in the copy, and there Pi could take the name of a file for what we give it.
  const before = process.cwd();
  process.chdir(folders.copy);
  onTestFinished(() => process.chdir(before));
  if (homedir() !== folders.pi || getAgentDir() !== folders.pi) throw new Error("not isolated");
  return folders;
}
type Folders = Awaited<ReturnType<typeof piFolders>>;

/** Files by path. */
export async function put(folder: string, files: Readonly<Record<string, string>>) {
  for (const [path, content] of Object.entries(files)) {
    await mkdir(dirname(join(folder, path)), { recursive: true });
    await writeFile(join(folder, path), content);
  }
}

export const profileOf = (change: { model?: string; reasoning?: string }) => ({
  profile: {
    name: "best",
    harness: "pi" as const,
    provider: "claude-bridge",
    model: "claude-opus-5-5",
    reasoning: "high",
    credential: "claude",
    ...change,
  },
  credential: null,
  unavailable: null,
});

export const orderFor = (workingDirectory: string, skills: string[] = []): AgentOrder => ({
  invocation: "i1",
  run: "r1",
  agent: {
    name: "builder",
    systemPrompt: null,
    tools: ["read", "bash", "edit", "write"],
    skills,
    mcp: [],
  },
  profile: profileOf({}),
  delegates: [],
  result: {},
  hasPullRequest: false,
  retries: 0,
  views: [],
  workingDirectory,
  toolOutputs: "/workspace/tool-outputs/i1",
  session: null,
});

export async function openPi(
  change: Partial<AgentOrder> = {},
  {
    folders,
    bridge,
    extensions = [],
    clock = controlledClock("2026-12-29T12:00:00Z"),
  }: {
    folders?: Folders;
    bridge?: string;
    extensions?: readonly ExtensionFactory[];
    clock?: Clock;
  } = {},
) {
  const { pi, sessions, copy, skills, toolOutputs } = folders ?? (await piFolders());
  const faux = fauxProvider({
    provider: "claude-bridge",
    // One that no test fills: Pi would summarize the session.
    models: [{ id: "claude-opus-5-5", reasoning: true, contextWindow: 10_000_000 }],
  });
  const double = agentHost();
  const open = openAgent({
    pi,
    sessions,
    clock,
    ...(bridge && { bridge }),
    extensions: [(api) => api.registerProvider(faux.provider), ...extensions],
  });
  const order = { ...orderFor(copy, [skills]), toolOutputs, ...change };
  const opened = await open(order, double.host);
  return { ...double, opened, faux, folders: { pi, sessions, copy, skills, toolOutputs } };
}

/** The same, for an agent that has to open. It stops with the test. */
export async function readyPi(...given: Parameters<typeof openPi>) {
  const { opened, faux, ...rest } = await openPi(...given);
  if (opened.kind === "not-started") throw new Error(opened.reason);
  let stopped: Promise<void> | undefined;
  const agent = { turn: opened.turn, stop: () => (stopped ??= opened.stop()) };
  onTestFinished(() => agent.stop());

  /** What each request had, in order. */
  const requests: (readonly Message[])[] = [];
  const systemPrompts: string[] = [];
  /** One turn. The model gives each answer in order, and the last one is `Finished.`. */
  function turn(
    answers: readonly (AssistantMessage | FauxContentBlock[])[] = [],
    message: TurnMessage = begin(),
  ) {
    faux.setResponses(
      [...answers, fauxAssistantMessage("Finished.")].map((answer) => ({ messages }) => {
        requests.push(messages.filter((sent) => sent.role !== "system"));
        systemPrompts.push(getCurrentSystemPrompt(messages));
        return Array.isArray(answer)
          ? fauxAssistantMessage(answer, { stopReason: "toolUse" })
          : answer;
      }),
    );
    return agent.turn(message);
  }
  /** One tool call, and what the agent read as its result. */
  async function use(tool: string, input: ToolCall["arguments"]) {
    await turn([[fauxToolCall(tool, input)]]);
    const result = requests.at(-1)?.at(-1);
    if (result?.role !== "toolResult") throw new Error("no tool ran");
    const [first] = result.content;
    const text = first?.type === "text" ? first.text : "";
    return { text, isError: result.isError, content: result.content };
  }
  return { ...rest, agent, turn, use, requests, systemPrompts, faux };
}

export const begin = (
  prompt = "Fix the bug.",
  context: Partial<InvocationContext> = {},
): TurnMessage => ({
  kind: "begin",
  prompt,
  context: {
    kind: "first",
    code: [],
    inputs: "/workspace/inputs/i1",
    recovery: [],
    unanswered: [],
    interrupted: [],
    returned: null,
    ...context,
  },
});
