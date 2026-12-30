import type { AssistantMessage, JsonValue } from "@earendil-works/pi-ai";
import type {
  ExtensionFactory,
  SessionEntry,
  SessionManager,
} from "@earendil-works/pi-coding-agent";
import type { AgentHost } from "../../application/agent-port.ts";
import { countEntries } from "../pi/session.ts";
import { deliveryTool } from "./factory-tools.ts";
import { fitToBridge, moveLongOutputs } from "./result.ts";
import type { Hide } from "./secrets.ts";

/** `delivery`: the call that brings the result, when it is about to run. */
type Count = (delivery?: string) => Promise<void>;

/** Tells the host each message once. What was in the session when it opened was told before. */
export function counter(
  host: AgentHost,
  session: SessionManager,
  model: { readonly provider: string; readonly model: string },
  delegation: string | null,
): Count {
  let told = session.getEntries().length;
  return async (delivery) => {
    const entries = session.getEntries().slice(told);
    // Pi ignores what fails at the end of a turn. Then these are still to tell, and stop the next call.
    const messages = countEntries(session.getSessionId(), model, entries, delivery);
    told += entries.length;
    if (messages.length > 0) {
      await host.counted(messages.map((message) => ({ ...message, delegation })));
    }
  };
}

type Door = {
  readonly host: AgentHost;
  /** null: the agent of the activity. */
  readonly delegation: string | null;
  readonly count: Count;
  /** Aborted when the agent was asked to stop. */
  readonly stopping: AbortSignal;
  /** Each call that the host began, by the id that Pi gives to it. */
  readonly calls: Map<string, string>;
  /** Where Pi keeps a long output. The path is the same in the sandbox. */
  readonly toolOutputs: string;
  readonly hide: Hide;
};

/** Every tool call goes through here, whatever tool it is. */
export const door =
  ({ host, delegation, count, stopping, calls, toolOutputs, hide }: Door): ExtensionFactory =>
  (pi) => {
    /** The calls of each script that did not end yet, by the id that Pi gives to them. */
    const inScripts = new Map<string, { script: string; ended: PromiseWithResolvers<void> }>();
    // Until Pi begins, it ignores `abort`.
    pi.on("agent_start", (_, context) => {
      if (stopping.aborted) context.abort();
    });
    // Pi waits for it before the tool acts.
    pi.on("tool_call", async ({ toolCallId, toolName, parentToolCallId: script }, context) => {
      if (script !== undefined) {
        inScripts.set(toolCallId, { script, ended: Promise.withResolvers() });
      }
      const delivers = toolName === deliveryTool;
      if (delivers && (script !== undefined || !isAlone(context.sessionManager))) {
        const reason = `Call ${toolName} by itself, outside a script, when nothing else is running.`;
        return { block: true, reason };
      }
      await count(delivers ? toolCallId : undefined);
      const inScript = script !== undefined;
      const answer = await host.beginCall({ tool: toolName, delegation, inScript });
      if (answer.kind === "refused") return { block: true, reason: answer.text };
      calls.set(toolCallId, answer.call);
      return undefined;
    });
    // Only a call that ran has it, before its end.
    pi.on("tool_result", async ({ toolCallId, toolName, parentToolCallId, isError, ...given }) => {
      const call = calls.get(toolCallId) as string;
      const isFailureOfServer = isError && toolName.startsWith("mcp__");
      try {
        // Before any cut, which would leave half of a token.
        const { content, details, structuredContent } = hide(
          {
            content: given.content,
            details: given.details,
            structuredContent: given.structuredContent as JsonValue,
          },
          isFailureOfServer,
        );
        await moveLongOutputs(host, { call, content, folder: toolOutputs, hide });
        return parentToolCallId === undefined
          ? { details, ...fitToBridge(content, isError) }
          : { details, content, structuredContent };
      } catch (error) {
        // Pi would ignore the failure, and give the agent what nobody checked.
        const text = `The factory could not check the result of this call, and held it back: ${hide(String(error))}`;
        return { content: [{ type: "text", text }], details: {}, isError: true };
      }
    });
    // It comes for every call, also for one that failed or was interrupted.
    pi.on("tool_execution_end", async ({ toolCallId }) => {
      // Pi ends a script without waiting for the calls that it left running, and interrupts them.
      const left = [...inScripts.values()].filter(({ script }) => script === toolCallId);
      await Promise.all(left.map(({ ended }) => ended.promise));
      const call = calls.get(toolCallId);
      if (call !== undefined) await host.endCall(call);
      inScripts.get(toolCallId)?.ended.resolve();
      inScripts.delete(toolCallId);
    });
    pi.on("turn_end", () => count());
  };

/** The last message of the model. */
export const lastAnswer = (
  session: Pick<SessionManager, "getEntries">,
): AssistantMessage | undefined => session.getEntries().findLast(isAnswer)?.message;

const isAnswer = (
  entry: SessionEntry,
): entry is Extract<SessionEntry, { type: "message" }> & { message: AssistantMessage } =>
  entry.type === "message" && entry.message.role === "assistant";

const isAlone = (session: Pick<SessionManager, "getEntries">) =>
  lastAnswer(session)?.content.filter(({ type }) => type === "toolCall").length === 1;
