import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import {
  type AssistantMessage,
  InMemoryModelsStore,
  type ModelThinkingLevel,
} from "@earendil-works/pi-ai";
import {
  type AgentSession,
  createAgentSession,
  createCodemodeExtension,
  DefaultResourceLoader,
  type ExtensionFactory,
  ModelRuntime,
  SessionManager,
  SettingsManager,
  type ToolDefinition,
} from "@earendil-works/pi-coding-agent";
import type { Clock } from "@factory/shared/clock";
import { writeDurably } from "@factory/shared/files";
import type { Value } from "../../api/types.ts";
import type {
  AgentHost,
  AgentOrder,
  AgentSetup,
  OfferedProfile,
  TurnEnd,
  TurnMessage,
} from "../../application/agent-port.ts";
import { classifyFailure } from "../pi/failure.ts";
import type { Agent } from "./channel.ts";
import { type Conversation, delegateTool, type NotStarted } from "./delegation.ts";
import { counter, door, lastAnswer } from "./door.ts";
import { deliverResult, factoryTools } from "./factory-tools.ts";
import { mcpServers } from "./mcp.ts";
import { textOf } from "./result.ts";
import { hideTokens } from "./secrets.ts";
import { textFor } from "./text.ts";
import { redirectedTools } from "./tools.ts";

/** The tool of Pi that runs a script of the agent, without files, network or processes. */
const scriptTool = "codemode";

/** The conversation is the one of Pi: Claude Code adds no preset, hook, server or memory of its own. */
const bridgeSettings = {
  systemPromptPreset: false,
  disableAllHooks: true,
  strictMcpConfig: true,
  autoMemoryEnabled: false,
};

type Base = {
  /** The folder of Pi. It is also the home folder of the process. */
  readonly pi: string;
  readonly sessions: string;
  readonly clock: Clock;
  /** The folder of the extension that brings the models. */
  readonly bridge?: string;
  /** Only a test has them, to bring other models. */
  readonly extensions?: readonly ExtensionFactory[];
};

/** Opens Pi in the copy of the code, as a person would, with tools that act in the host. */
export const openAgent =
  (base: Base) =>
  async (order: AgentOrder, host: AgentHost): Promise<({ kind: "ready" } & Agent) | NotStarted> => {
    // The bridge reads it when Pi loads it.
    await writeDurably(
      join(base.pi, "claude-bridge.json"),
      JSON.stringify({ provider: bridgeSettings }),
    );
    const place = { ...base, host, order, tokens: await tokensOf(order) };
    const stopping = new AbortController();
    let delivered: Value | undefined;
    const ownTools = [deliverResult(order, (output) => void (delivered = output))];
    if (order.delegates.length > 0) {
      const open: Parameters<typeof delegateTool>[0]["open"] = (agent, given) =>
        openConversation(place, {
          ...given,
          agent,
          sessionManager: newSession(join(base.sessions, given.delegation), order),
          ownTools: [],
        });
      ownTools.push(delegateTool({ host, delegates: order.delegates, open }));
    }
    const conversation = await openConversation(place, {
      agent: order.agent,
      profile: order.profile,
      delegation: null,
      sessionManager:
        order.session === null
          ? newSession(join(base.sessions, "activity"), order)
          : SessionManager.open(order.session.file),
      ownTools,
      stopping: stopping.signal,
    });
    if (conversation.kind === "not-started") return conversation;
    const { skills, ask, close } = conversation;

    async function take(message: TurnMessage): Promise<TurnEnd> {
      const { text, expand } = textFor(message, skills());
      delivered = undefined;
      const end = await ask(text, expand);
      if (delivered !== undefined) return { kind: "delivered", output: delivered };
      switch (end.kind) {
        case "answered":
          return { kind: "nothing-delivered" };
        case "failed":
          return { kind: "provider-failed", ...end.failure };
        case "stopped":
          return end;
      }
    }
    let turn: Promise<unknown> = Promise.resolve();
    return {
      kind: "ready",
      turn: (message) => {
        const taken = take(message);
        turn = taken;
        return taken;
      },
      async stop() {
        stopping.abort();
        await turn;
        await close();
      },
    };
  };

type Speaker = {
  readonly agent: AgentSetup;
  readonly profile: OfferedProfile;
  /** null: the agent of the activity. */
  readonly delegation: string | null;
  readonly sessionManager: SessionManager;
  /** The ones that only this agent has. */
  readonly ownTools: readonly ToolDefinition[];
  /** Aborted when this agent has to stop. */
  readonly stopping: AbortSignal;
};
type Place = Base & {
  readonly host: AgentHost;
  readonly order: AgentOrder;
  /** The value of each token of an MCP server, by its path. */
  readonly tokens: ReadonlyMap<string, string>;
};

/** The agent of the activity and the ones that it calls open in the same way. */
async function openConversation(
  { pi, clock, bridge, extensions = [], host, order, tokens }: Place,
  { agent, profile, delegation, sessionManager, ownTools, stopping }: Speaker,
): Promise<Conversation | NotStarted> {
  const { workingDirectory: cwd, toolOutputs } = order;
  const { provider, model } = profile.profile;
  const count = counter(host, sessionManager, { provider, model }, delegation);
  const calls = new Map<string, string>();
  const tools = [
    ...redirectedTools({ host, workingDirectory: cwd, home: pi, calls }),
    ...factoryTools({ host, calls }),
    ...ownTools,
  ];
  const names: readonly string[] = [...agent.tools, ...ownTools.map(({ name }) => name)];
  const isOffered = ({ name }: ToolDefinition) => names.includes(name);
  const hide = hideTokens([...tokens.values()]);
  const servers = mcpServers(agent.mcp, { tokens, hide });

  const settingsManager = settingsFor(order.retries);
  const resourceLoader = new DefaultResourceLoader({
    cwd,
    agentDir: pi,
    settingsManager,
    noExtensions: true,
    additionalExtensionPaths: bridge === undefined ? [] : [join(bridge, "src/index.ts")],
    extensionFactories: [
      ...extensions,
      // With models, a script would spend without asking the host.
      createCodemodeExtension({ models: false }),
      ...(agent.mcp.length > 0 ? [servers.extension] : []),
      door({ host, delegation, count, stopping, calls, toolOutputs, hide }),
    ],
    // On equal names, Pi keeps the first one.
    additionalSkillPaths: [...agent.skills, join(cwd, ".agents/skills"), join(cwd, ".pi/skills")],
    // As `systemPrompt`, Pi would read the file of the repository that has this text as its name.
    systemPromptOverride: () => agent.systemPrompt ?? undefined,
  });
  await resourceLoader.reload({ resolveProjectTrust: async () => false });
  const modelRuntime = await ModelRuntime.create({
    // Without any login. Pi creates it, empty: its folder has to be one that it can write.
    authPath: join(pi, "no-login.json"),
    modelsPath: null,
    modelsStore: new InMemoryModelsStore(),
    allowModelNetwork: false,
  });
  const { session } = await createAgentSession({
    cwd,
    agentDir: pi,
    settingsManager,
    resourceLoader,
    modelRuntime,
    sessionManager,
    customTools: tools.filter(isOffered),
    excludeTools: tools.filter((tool) => !isOffered(tool)).map(({ name }) => name),
  });
  await session.bindExtensions({});
  await chooseModel(session, profile);
  await servers.connected(clock, stopping);

  stopping.addEventListener("abort", () => session.abort());
  async function close(): Promise<void> {
    await session.extensionRunner.emit({ type: "session_shutdown", reason: "quit" });
    session.dispose();
    await modelRuntime.dispose();
  }
  const reason = differenceFrom({ profile, names }, session, tools);
  if (reason !== null) {
    await close();
    // Without the bridge, for example, there is no model.
    const errors = resourceLoader.getExtensions().errors.map(({ error }) => error);
    return { kind: "not-started", reason: [reason, ...errors].join("\n") };
  }

  return {
    kind: "ready",
    skills: () => resourceLoader.getSkills().skills,
    async ask(text, expand = false) {
      await session.prompt(text, { expandPromptTemplates: expand });
      await count();
      if (stopping.aborted) return { kind: "stopped" };
      // Without a stop, a turn always ends in one.
      const last = lastAnswer(sessionManager) as AssistantMessage;
      return last.stopReason === "error"
        ? { kind: "failed", failure: classifyFailure(last, clock.now()) }
        : { kind: "answered", text: textOf(last.content) };
    },
    close,
  };
}

const newSession = (folder: string, { workingDirectory }: AgentOrder) =>
  SessionManager.create(workingDirectory, folder);

async function tokensOf({ agent, delegates }: AgentOrder): Promise<Map<string, string>> {
  const servers = [agent, ...delegates].flatMap(({ mcp }) => mcp);
  const paths = servers.flatMap(({ token }) => token ?? []);
  const values = paths.map(async (path) => [path, (await readFile(path, "utf8")).trim()] as const);
  // One that is empty would be found between any two letters.
  return new Map((await Promise.all(values)).filter(([, value]) => value !== ""));
}

const settingsFor = (retries: number) =>
  SettingsManager.inMemory(
    {
      // It would spend tokens, and leave in the session an entry that `readSession` refuses.
      cacheWarming: "off",
      defaultTools: [`+${scriptTool}`],
      retry: {
        enabled: retries > 0,
        maxRetries: retries,
        baseDelayMs: 2_000,
        maxAgentDelayMs: 60_000,
      },
    },
    // What the repository has for Pi would run beside the login.
    { projectTrusted: false },
  );

async function chooseModel(session: AgentSession, { profile }: OfferedProfile): Promise<void> {
  const { provider, model: id, reasoning } = profile;
  const model = session.modelRuntime.getModel(provider, id);
  // `differenceFrom` tells the model that is missing.
  if (model === undefined) return;
  await session.setModel(model);
  session.setThinkingLevel(reasoning as ModelThinkingLevel);
}

/** Pi changes in silence what it does not have. null: it opened with what was asked. */
function differenceFrom(
  { profile, names }: { profile: OfferedProfile; names: readonly string[] },
  session: AgentSession,
  ours: readonly unknown[],
): string | null {
  const { provider, model, reasoning } = profile.profile;
  const asked = {
    model: `${provider}/${model}`,
    reasoning,
    tools: [...names, scriptTool].toSorted(),
  };
  const opened = {
    model: `${session.model?.provider}/${session.model?.id}`,
    reasoning: session.thinkingLevel,
    tools: session
      .getActiveToolNames()
      // One of Pi would act in the copy, in this machine.
      .map((name) =>
        name === scriptTool || ours.includes(session.getToolDefinition(name))
          ? name
          : `${name}, original do Pi`,
      )
      .toSorted(),
  };
  return isDeepStrictEqual(asked, opened)
    ? null
    : `O Pi não abriu como foi pedido.\nPedido: ${JSON.stringify(asked)}\nAberto: ${JSON.stringify(opened)}`;
}
