import type { RunSessions } from "../api/run-sessions.ts";
import type { RunRepository, SessionStore } from "./ports.ts";
import { sessionsOf } from "./recover.ts";

type Copied = Awaited<ReturnType<RunSessions["copy"]>>;
type Problem = Extract<Copied, { readonly kind: "unavailable" }>["code"];
/** Why nobody can copy a session that the Factory kept. null: it is as it was kept. */
export type LookAtSession = (digest: string) => Promise<Problem | null>;

export const createLookAtSession =
  ({
    sessions,
    log,
  }: {
    readonly sessions: SessionStore;
    readonly log: (entry: { code: string } & Record<string, unknown>) => void;
  }): LookAtSession =>
  async (digest) => {
    try {
      const state = await sessions.check(digest);
      return state === "intact" ? null : `session-${state}`;
    } catch (error) {
      log({ code: "session-not-read", digest, error });
      return "session-unreadable";
    }
  };

export function createRunSessions({
  runs,
  sessions,
  lookAtSession,
}: {
  readonly runs: RunRepository;
  readonly sessions: SessionStore;
  readonly lookAtSession: LookAtSession;
}): RunSessions {
  /** The digest of the file, or why there is none. */
  function find(session: string): { readonly digest: string } | Problem {
    // As the document has it: the identity came from outside.
    const found = runs.citing(JSON.stringify(session));
    const kept = found
      .flatMap((each) => ("run" in each ? sessionsOf(each.run) : []))
      .find((each) => each.session === session);
    if (kept) return kept;
    return found.some((each) => "damaged" in each) ? "session-unreadable" : "session-missing";
  }

  async function copy(session: string, into: string): Promise<Copied> {
    const kept = find(session);
    if (typeof kept === "string") return { kind: "unavailable", code: kept };
    const code = await lookAtSession(kept.digest);
    if (code === null) {
      const kind = await sessions.copy(kept.digest, into);
      // It went away in the meantime: another look says what became of it.
      return kind === "missing" ? await copy(session, into) : { kind };
    }
    const now = find(session);
    // An agent that went on with it ended in the meantime, and left another file in its place.
    const isAnother = typeof now === "object" && now.digest !== kept.digest;
    return isAnother ? await copy(session, into) : { kind: "unavailable", code };
  }

  return {
    async copy({ session, into }) {
      // It would go to the folder where the Controller began.
      if (!into.startsWith("/")) throw new Error(`${into} is not an absolute path`);
      return await copy(session, into);
    },
  };
}
