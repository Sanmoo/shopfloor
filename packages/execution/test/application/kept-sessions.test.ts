import { expect, test } from "vitest";
import { createLookAtSession, createRunSessions } from "../../src/application/kept-sessions.ts";
import { createRunHistory } from "../../src/application/run-history.ts";
import type { Run } from "../../src/domain/run.ts";
import { agentMachine, memoryFiles } from "../doubles/agent-machine.ts";
import { sessionsInMemory } from "../doubles/kept-sessions.ts";
import { nothing, recordsInMemory } from "../doubles/records.ts";
import { endless } from "../doubles/writes.ts";
import { invocation, occurrence } from "../invocation.ts";
import { started } from "../started.ts";

const at = "2026-12-30T10:05:00.000Z";

/** The agent that goes on with the conversation ends while the file of the one before it is looked at, or copied, and that file goes away. */
async function replacing(during: "check" | "copy" = "check") {
  const files = memoryFiles();
  const { sessions } = sessionsInMemory({ ...agentMachine(() => [], { files }), files }, endless());
  const kept = nothing();
  const { runs } = recordsInMemory(kept, endless());
  const keep = async (text: string) => {
    files.write("left", text);
    return { session: "s1", digest: await sessions.add({ path: "left" }) };
  };
  const first = await keep("one");
  const over = { goneAt: at, endedAt: at, session: "s1", end: { at, cause: "level" } } as const;
  const runWith = (session: typeof first): Run => ({
    ...started,
    occurrences: [occurrence({ session })],
    invocations: [invocation(over)],
  });
  kept.runs.set("r1", runWith(first));
  let isReplaced = false;
  async function replace(moment: typeof during) {
    if (isReplaced || moment !== during) return;
    isReplaced = true;
    kept.runs.set("r1", runWith(await keep("one, and two")));
    await sessions.remove(first.digest);
  }
  const replaced: typeof sessions = {
    ...sessions,
    async check(digest) {
      await replace("check");
      return await sessions.check(digest);
    },
    async copy(digest, into) {
      await replace("copy");
      return await sessions.copy(digest, into);
    },
  };
  const lookAtSession = createLookAtSession({ sessions: replaced, log: () => undefined });
  return { files, runs, sessions: replaced, lookAtSession };
}

test.each(["check", "copy"] as const)(
  "the copy is of the conversation that took the place of the one that it found, in the middle of the %s",
  async (moment) => {
    const place = await replacing(moment);
    const copied = await createRunSessions(place).copy({ session: "s1", into: "/copy" });
    expect(copied).toEqual({ kind: "copied" });
    expect(place.files.texts.get("/copy")).toBe("one, and two");
  },
);

test("the history does not say that a session is missing because another one took its place", async () => {
  const place = await replacing();
  const answer = await createRunHistory(place).read({ unit: "u1" });
  expect(answer).toMatchObject({
    runs: [
      {
        occurrences: [
          { attempts: [{}, { invocations: [{ session: { session: "s1", code: null } }] }] },
        ],
      },
    ],
  });
});
