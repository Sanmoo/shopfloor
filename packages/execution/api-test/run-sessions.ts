import { contractTests } from "@factory/shared/contract-tests";
import { assert } from "vitest";
import type { RunSessions } from "../src/api/run-sessions.ts";

type Answer = Awaited<ReturnType<RunSessions["copy"]>>;
type Code = Extract<Answer, { readonly kind: "unavailable" }>["code"];

export type RunSessionsSetup = {
  sessions: RunSessions;
  /** Two sessions that are kept, and what each one says. */
  activity: { readonly session: string; readonly content: string };
  delegation: { readonly session: string; readonly content: string };
  /** The absolute path of a folder that exists, with nothing in it. */
  folder: string;
  /** What is in that path. undefined: nothing. */
  read: (path: string) => Promise<string | undefined>;
  write: (path: string, content: string) => Promise<void>;
  /** From now on, nobody may write in `folder`. */
  forbid: () => Promise<void>;
  /** Leaves the kept file of the session of the activity without use. */
  spoil: (code: Code) => Promise<void>;
};

const copied =
  (whose: "activity" | "delegation") =>
  async (setup: RunSessionsSetup): Promise<Answer> => {
    const into = `${setup.folder}/copy.jsonl`;
    const { session, content } = setup[whose];
    const answer = await setup.sessions.copy({ session, into });
    assert.equal(await setup.read(into), content);
    return answer;
  };
const unavailable =
  (code: Code) =>
  async (setup: RunSessionsSetup): Promise<Answer> => {
    await setup.spoil(code);
    const into = `${setup.folder}/copy.jsonl`;
    const answer = await setup.sessions.copy({ session: setup.activity.session, into });
    assert.deepEqual(answer, { kind: "unavailable", code });
    assert.isUndefined(await setup.read(into));
    return answer;
  };

export const runSessionsContractTests = contractTests<RunSessions, RunSessionsSetup>(
  "run-sessions",
  "provided",
  {
    copy: {
      copied: {
        "the one of an activity": copied("activity"),
        "the one of a delegation": copied("delegation"),
      },
      "file-exists": {
        "what was there stays as it was": async (setup) => {
          const into = `${setup.folder}/copy.jsonl`;
          await setup.write(into, "of somebody else");
          const answer = await setup.sessions.copy({ session: setup.activity.session, into });
          assert.equal(await setup.read(into), "of somebody else");
          return answer;
        },
      },
      "not-a-folder": {
        "the folder does not exist": ({ sessions, activity: { session }, folder }) =>
          sessions.copy({ session, into: `${folder}/none/copy.jsonl` }),
        "it is a file": async ({ sessions, activity: { session }, folder, write }) => {
          await write(`${folder}/file`, "of somebody else");
          return await sessions.copy({ session, into: `${folder}/file/copy.jsonl` });
        },
      },
      "not-written": {
        "the folder does not let anyone write": async ({
          sessions,
          activity,
          folder,
          ...setup
        }) => {
          await setup.forbid();
          const into = `${folder}/copy.jsonl`;
          const answer = await sessions.copy({ session: activity.session, into });
          assert.deepEqual(answer, { kind: "not-written", reason: "EACCES: permission denied" });
          assert.isUndefined(await setup.read(into));
          return answer;
        },
      },
      unavailable: {
        "nobody knows it": async ({ sessions, folder }) => {
          const into = `${folder}/copy.jsonl`;
          const answer = await sessions.copy({ session: "another one", into });
          assert.deepEqual(answer, { kind: "unavailable", code: "session-missing" });
          return answer;
        },
        "its file is gone": unavailable("session-missing"),
        "its file was changed": unavailable("session-altered"),
        "its file cannot be read": unavailable("session-unreadable"),
      },
    },
  },
);

/** `kept`: what each session says, or why it cannot be copied. `files`: what is in each path. `folders`: the ones that exist. `closed`: of these, the
 *  ones where nobody may write. */
export function runSessionsStandIn(): RunSessions & {
  readonly kept: Map<string, { readonly content: string } | { readonly code: Code }>;
  readonly files: Map<string, string>;
  readonly folders: Set<string>;
  readonly closed: Set<string>;
} {
  const kept = new Map<string, { readonly content: string } | { readonly code: Code }>();
  const files = new Map<string, string>();
  const folders = new Set<string>();
  const closed = new Set<string>();
  return {
    kept,
    files,
    folders,
    closed,
    async copy({ session, into }) {
      const found = kept.get(session) ?? { code: "session-missing" };
      if ("code" in found) return { kind: "unavailable", code: found.code };
      if (files.has(into)) return { kind: "file-exists" };
      const folder = into.slice(0, into.lastIndexOf("/"));
      if (!folders.has(folder)) return { kind: "not-a-folder" };
      if (closed.has(folder)) return { kind: "not-written", reason: "EACCES: permission denied" };
      files.set(into, found.content);
      return { kind: "copied" };
    },
  };
}
