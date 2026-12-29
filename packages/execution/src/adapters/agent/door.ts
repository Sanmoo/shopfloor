import type { ExtensionFactory, SessionManager } from "@earendil-works/pi-coding-agent";
import type { AgentHost } from "../../application/agent-port.ts";
import { countEntries } from "../pi/session.ts";

/** Tells the host each message once. What was in the session when it opened was told before. */
export function counter(
  host: AgentHost,
  session: SessionManager,
  model: { readonly provider: string; readonly model: string },
): () => Promise<void> {
  let told = session.getEntries().length;
  return async () => {
    const entries = session.getEntries().slice(told);
    // Pi ignores what fails at the end of a turn. Then these are still to tell, and stop the next call.
    const messages = countEntries(session.getSessionId(), model, entries);
    told += entries.length;
    if (messages.length > 0) {
      await host.counted(messages.map((message) => ({ ...message, delegation: null })));
    }
  };
}

type Door = {
  readonly host: AgentHost;
  readonly count: () => Promise<void>;
  /** Aborted when the agent was asked to stop. */
  readonly stopping: AbortSignal;
  /** Each call that the host began, by the id that Pi gives to it. */
  readonly calls: Map<string, string>;
};

/** Every tool call goes through here, whatever tool it is. */
export const door =
  ({ host, count, stopping, calls }: Door): ExtensionFactory =>
  (pi) => {
    // Until Pi begins, it ignores `abort`.
    pi.on("agent_start", (_, context) => {
      if (stopping.aborted) context.abort();
    });
    // Pi waits for it before the tool acts.
    pi.on("tool_call", async ({ toolCallId, toolName, parentToolCallId }) => {
      await count();
      const inScript = parentToolCallId !== undefined;
      const answer = await host.beginCall({ tool: toolName, delegation: null, inScript });
      if (answer.kind === "refused") return { block: true, reason: answer.text };
      calls.set(toolCallId, answer.call);
      return undefined;
    });
    // It comes for every call, also for one that failed or was interrupted.
    pi.on("tool_execution_end", async ({ toolCallId }) => {
      const call = calls.get(toolCallId);
      if (call !== undefined) await host.endCall(call);
    });
    pi.on("turn_end", count);
  };
