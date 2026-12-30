import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { InMemoryModelsStore, type ModelThinkingLevel } from "@earendil-works/pi-ai";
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
import type { AgentHost, AgentOrder, TurnEnd, TurnMessage } from "../../application/agent-port.ts";
import { classifyFailure } from "../pi/failure.ts";
import type { Agent } from "./channel.ts";
import { counter, door, lastAnswer } from "./door.ts";
import { deliveryTool, factoryTools } from "./factory-tools.ts";
import { mcpServers } from "./mcp.ts";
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
type Opened =
  | ({ readonly kind: "ready" } & Agent)
  | { readonly kind: "not-started"; readonly reason: string };

/** Opens Pi in the copy of the code, as a person would, with tools that act in the host. */
export const openAgent =
  ({ pi, sessions, clock, bridge, extensions = [] }: Base) =>
  async (order: AgentOrder, host: AgentHost): Promise<Opened> => {
    const { agent, workingDirectory: cwd } = order;
    const { provider, model } = order.profile.profile;
    const sessionManager = openSession(join(sessions, "activity"), order);
    const count = counter(host, sessionManager, { provider, model });
    const calls = new Map<string, string>();
    let delivered: Value | undefined;
    const deliver = (output: Value) => void (delivered = output);
    const tools = [
      ...redirectedTools({ host, workingDirectory: cwd, home: pi, calls }),
      ...factoryTools({ host, calls, order, deliver }),
    ];
    const names: readonly string[] = [...agent.tools, deliveryTool];
    const isOffered = ({ name }: ToolDefinition) => names.includes(name);
    const stopping = new AbortController();
    const tokens = await tokensOf(order);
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
        door({
          host,
          count,
          stopping: stopping.signal,
          calls,
          toolOutputs: order.toolOutputs,
          hide,
        }),
      ],
      // On equal names, Pi keeps the first one.
      additionalSkillPaths: [...agent.skills, join(cwd, ".agents/skills"), join(cwd, ".pi/skills")],
      // As `systemPrompt`, Pi would read the file of the repository that has this text as its name.
      systemPromptOverride: () => agent.systemPrompt ?? undefined,
    });
    // The bridge reads it when Pi loads it.
    await writeDurably(
      join(pi, "claude-bridge.json"),
      JSON.stringify({ provider: bridgeSettings }),
    );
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
    await chooseModel(session, order);
    await servers.connected(clock, stopping.signal);

    async function close(): Promise<void> {
      await session.extensionRunner.emit({ type: "session_shutdown", reason: "quit" });
      session.dispose();
      await modelRuntime.dispose();
    }
    const reason = differenceFrom(order, session, tools);
    if (reason !== null) {
      await close();
      // Without the bridge, for example, there is no model.
      const errors = resourceLoader.getExtensions().errors.map(({ error }) => error);
      return { kind: "not-started", reason: [reason, ...errors].join("\n") };
    }

    async function take(message: TurnMessage): Promise<TurnEnd> {
      const { text, expand } = textFor(message, resourceLoader.getSkills().skills);
      delivered = undefined;
      await session.prompt(text, { expandPromptTemplates: expand });
      await count();
      if (delivered !== undefined) return { kind: "delivered", output: delivered };
      if (stopping.signal.aborted) return { kind: "stopped" };
      const last = lastAnswer(sessionManager);
      return last?.stopReason === "error"
        ? { kind: "provider-failed", ...classifyFailure(last, clock.now()) }
        : { kind: "nothing-delivered" };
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
        await session.abort();
        await turn;
        await close();
      },
    };
  };

const openSession = (folder: string, { session, workingDirectory }: AgentOrder) =>
  session === null
    ? SessionManager.create(workingDirectory, folder)
    : SessionManager.open(session.file);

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

async function chooseModel(session: AgentSession, { profile }: AgentOrder): Promise<void> {
  const { provider, model: id, reasoning } = profile.profile;
  const model = session.modelRuntime.getModel(provider, id);
  // `differenceFrom` tells the model that is missing.
  if (model === undefined) return;
  await session.setModel(model);
  session.setThinkingLevel(reasoning as ModelThinkingLevel);
}

/** Pi changes in silence what it does not have. null: it opened with what was asked. */
function differenceFrom(
  { agent, profile }: AgentOrder,
  session: AgentSession,
  ours: readonly unknown[],
): string | null {
  const { provider, model, reasoning } = profile.profile;
  const asked = {
    model: `${provider}/${model}`,
    reasoning,
    tools: [...agent.tools, deliveryTool, scriptTool].toSorted(),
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
