import { createMcpExtension, type ExtensionFactory } from "@earendil-works/pi-coding-agent";
import type { Clock } from "@factory/shared/clock";
import type { AgentSetup } from "../../application/agent-port.ts";
import type { Hide } from "./secrets.ts";

const maxWait = 10_000;

type Given = {
  /** The value of each token, by its path. */
  readonly tokens: ReadonlyMap<string, string>;
  readonly hide: Hide;
};

/** The servers of one agent, through the client of Pi. A script of the agent calls their tools. */
export function mcpServers(servers: AgentSetup["mcp"], { tokens, hide }: Given) {
  const connections: Promise<unknown>[] = [];
  const connect = createMcpExtension({
    loadConfig: () => ({ servers: servers.map((server) => entryOf(server, tokens)), errors: [] }),
    // A server may write its token there.
    logPath: "/dev/null",
  });
  /** What a server says of itself, and why it did not connect, reach the agent outside the result of a call. */
  const extension: ExtensionFactory = async (pi) => {
    await connect({
      ...pi,
      registerTool(tool) {
        // Pi takes a while for each one, and a server may have thousands that the agent does not have.
        if (tool.exposure !== "hidden") pi.registerTool(hide(tool, true));
      },
      registerPendingNamespace(namespace, ready) {
        const connection = ready.catch((error: Error) => {
          throw new Error(hide(error.message, true));
        });
        connections.push(connection);
        pi.registerPendingNamespace(namespace, connection);
      },
    });
    pi.on("before_agent_start", ({ systemPromptOptions: { sections } }) => {
      Object.assign(sections, hide(sections, true));
    });
  };
  return {
    extension,
    /** One that connects later changes the system prompt, and loses the cache of the model. */
    async connected(clock: Clock, stopping: AbortSignal): Promise<void> {
      await Promise.race([Promise.allSettled(connections), clock.sleep(maxWait, stopping)]);
    },
  };
}

function entryOf({ name, url, token, tools }: AgentSetup["mcp"][number], tokens: Given["tokens"]) {
  // Pi would take `*` as any text, and `$` as the start of the name of a variable.
  const declared = tools.filter((tool) => !tool.includes("*"));
  const value = token === null ? undefined : tokens.get(token)?.replaceAll("$", "$$$$");
  return {
    name,
    source: "factory",
    config: {
      url,
      ...(value !== undefined && { headers: { Authorization: `Bearer ${value}` } }),
      exposure: "hidden" as const,
      toolExposure: Object.fromEntries(declared.map((tool) => [tool, "codemode" as const])),
    },
  };
}
