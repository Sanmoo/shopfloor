import { appendFile } from "node:fs/promises";
import { join } from "node:path";
import {
  runHistoryContractTests,
  runHistoryStandIn,
  sampleHistory,
} from "../../api-test/run-history.ts";
import type { RecordedOccurrence, RecordedRun } from "../../src/api/run-history.ts";
import type { RunRecord } from "../../src/application/ports.ts";
import type { Invocation, KeptSession } from "../../src/domain/invocation.ts";
import type { Occurrence, Result, Run } from "../../src/domain/run.ts";
import { delegation, invocation, occurrence, profile } from "../invocation.ts";
import { requestOf } from "../request.ts";
import { started } from "../started.ts";
import { executionFor } from "./execution.ts";

runHistoryContractTests("stand-in", async () => {
  const history = runHistoryStandIn();
  return { history, begin: async () => void history.kept.set("u1", sampleHistory) };
});

type Known = Extract<RecordedRun, { readonly unreadable: false }>;
type RecordedAttempt = RecordedOccurrence["attempts"][number];

/** What the module would have recorded for the answer to be that one. `sessions`: the kept ones. */
function documentOf(known: Known, sessions: ReadonlyMap<string, KeptSession>) {
  const { definition, process, startedAt, finishedAt, state, occurrences } = known;
  const calls: RunRecord[] = [];
  const keptOf = (session: string | null) => (session && sessions.get(session)) || null;
  function invocationOf(
    given: RecordedAttempt["invocations"][number],
    attempt: number,
  ): Invocation {
    const { invocation: id, model, turns, end, session, delegations } = given;
    const isOver = end !== null;
    const at = turns[0]?.from ?? startedAt;
    if (!isOver)
      for (const [index, { tool }] of given.calls
        .flatMap((each) => Array.from({ length: each.count }, () => each))
        .entries())
        calls.push({
          kind: "call-started",
          invocation: id,
          number: index + 1,
          delegation: null,
          tool,
          at,
        });
    return invocation({
      id,
      attempt,
      profile: { ...profile, model },
      turns: turns.map((turn) => ({ ...turn, markedAt: turn.to ?? turn.from })),
      end: isOver ? ({ at, cause: end } as Invocation["end"]) : null,
      goneAt: isOver ? at : null,
      endedAt: isOver ? at : null,
      session: session.session,
      delegations: delegations.map(({ model: used, session: own, ...rest }, index) =>
        delegation({
          ...rest,
          id: `d${index + 1}`,
          profile: used === null ? null : { ...profile, model: used },
          session: keptOf(own),
        }),
      ),
      calls: isOver ? given.calls : [],
    });
  }
  function occurrenceOf(given: RecordedOccurrence, position: string): Occurrence {
    const { step, spent, result, acceptedAt, attempts } = given;
    const last = attempts
      .flatMap(({ invocations }) => invocations)
      .findLast((e) => e.session.session);
    return occurrence({
      position,
      step,
      spent,
      attempt: attempts.length,
      isAttemptOpen: result === null,
      session: keptOf(last?.session.session ?? null),
      result: result && {
        output: result as Result["output"],
        acceptedAt: acceptedAt!,
        version: "c2",
        change: null,
      },
    });
  }
  const run: Run = {
    ...started,
    request: { ...requestOf(known.run, "u1"), definition, process },
    startedAt,
    finishedAt,
    outcome: state === "concluded" ? state : null,
    occurrences: occurrences.map((each, index) => occurrenceOf(each, String(index))),
    invocations: occurrences.flatMap(({ attempts }) =>
      attempts.flatMap(({ number, invocations }) =>
        invocations.map((each) => invocationOf(each, number)),
      ),
    ),
  };
  return { run, calls };
}

runHistoryContractTests("real", async (t) => {
  const { module, runs, directory, damage, keepSession } = await executionFor(t);
  return {
    history: module().runHistory,
    async begin() {
      const sessions = new Map<string, KeptSession>();
      const readable = sampleHistory.flatMap((each) => (each.unreadable ? [] : [each]));
      for (const { occurrences } of readable)
        for (const { invocations } of occurrences.flatMap(({ attempts }) => attempts))
          for (const { session, delegations } of invocations)
            for (const id of [session.session, ...delegations.map((each) => each.session)])
              if (id) sessions.set(id, await keepSession(id, `the conversation ${id}`));
      for (const known of sampleHistory) {
        if (known.unreadable) {
          runs.create(known.run, {
            ...started,
            request: requestOf(known.run, "u1"),
            outcome: "ended",
          });
          damage(known.run);
          continue;
        }
        const { run, calls } = documentOf(known, sessions);
        runs.create(known.run, run);
        runs.update(known.run, (current) => current, calls);
      }
      const { digest } = sessions.get("019438a1-0000-7000-8000-0000000000c3")!;
      await appendFile(join(directory, "contents", digest), "x");
      runs.create("r9", { ...started, request: requestOf("r9", "u2") });
    },
  };
});
