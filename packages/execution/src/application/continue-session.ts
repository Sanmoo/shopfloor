import type { Fact } from "../api/types.ts";
import type { AgentSessions } from "./agent-port.ts";
import type { Pass } from "./pass.ts";
import type { RunRepository, SessionStore } from "./ports.ts";

/** `file`: the conversation to continue. null: it begins again. `lost`: why, for the agent. Empty: nobody did anything before it. */
export type Conversation = { readonly file: string | null; readonly lost: readonly Fact[] };

const reasons = {
  "session-missing": "cannot be found",
  "session-altered": "was changed by someone else",
  "session-unreadable": "cannot be read",
} as const;
type Problem = keyof typeof reasons;

/** Whether an agent of the activity used any tool. `sandbox`: in that one. */
export const hasActed = (
  runs: Pick<RunRepository, "callsOf">,
  { run, position }: Pick<Pass, "run" | "position">,
  sandbox?: string,
): boolean =>
  run().invocations.some(
    (each) =>
      each.position === position &&
      (sandbox === undefined || each.sandbox === sandbox) &&
      runs.callsOf(each.id).length > 0,
  );

/** Only a conversation that is exactly the one that the Factory kept goes on. */
export const createContinueSession =
  ({
    runs,
    sessions,
    agentSessions,
    log,
  }: {
    readonly runs: Pick<RunRepository, "callsOf">;
    readonly sessions: SessionStore;
    readonly agentSessions: AgentSessions;
    readonly log: (entry: { code: string } & Record<string, unknown>) => void;
  }) =>
  async (pass: Pass): Promise<Conversation> => {
    /** `empty`: the model never answered. */
    async function look(digest: string): Promise<Conversation | Problem | "empty"> {
      try {
        const state = await sessions.check(digest);
        if (state !== "intact") return `session-${state}`;
        const content = await agentSessions.messages(sessions.pathOf(digest));
        if (content.kind === "unreadable") return "session-unreadable";
        // Told to go on, the model would not know from what.
        if (content.messages.length === 0) return "empty";
        return { file: sessions.pathOf(digest), lost: [] };
      } catch (error) {
        log({ code: "session-not-read", run: pass.id, position: pass.position, error });
        return "session-unreadable";
      }
    }

    const kept = pass.occurrence().session;
    const found = kept ? await look(kept.digest) : "empty";
    if (typeof found === "object") return found;
    if (found === "empty" && !hasActed(runs, pass)) return { file: null, lost: [] };
    const code = found === "empty" ? "session-missing" : found;
    log({ code, run: pass.id, position: pass.position });
    const text = `Another process worked on this task before you, and its conversation ${reasons[code]}. Check what is already done before you begin.`;
    return { file: null, lost: [{ code, text }] };
  };
