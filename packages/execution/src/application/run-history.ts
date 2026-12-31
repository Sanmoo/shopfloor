import type {
  RecordedInvocation,
  RecordedOccurrence,
  RecordedRun,
  RunHistory,
} from "../api/run-history.ts";
import { countsOf } from "../domain/cessation.ts";
import type { Invocation } from "../domain/invocation.ts";
import type { Occurrence, Run } from "../domain/run.ts";
import { stateOf, stateOfRun } from "../domain/situation.ts";
import { spentOf } from "../domain/stops.ts";
import type { LookAtSession } from "./kept-sessions.ts";
import type { FoundRun, RunRepository } from "./ports.ts";

/** What became of the file of each session, by its digest. */
type Looks = ReadonlyMap<string, Awaited<ReturnType<LookAtSession>>>;

export function createRunHistory({
  runs,
  lookAtSession,
}: {
  readonly runs: RunRepository;
  readonly lookAtSession: LookAtSession;
}): RunHistory {
  /** The Factory keeps only the last conversation of the activity: an earlier one is gone. */
  function sessionOf(
    { session, endedAt }: Invocation,
    kept: Occurrence["session"],
    looks: Looks,
  ): RecordedInvocation["session"] {
    if (endedAt === null) return { session, code: null };
    const isKept = kept !== null && session !== null && kept.session === session;
    return { session, code: isKept ? looks.get(kept.digest)! : "session-missing" };
  }

  const invocationOf = (
    invocation: Invocation,
    kept: Occurrence["session"],
    looks: Looks,
  ): RecordedInvocation => ({
    invocation: invocation.id,
    model: invocation.profile.model,
    turns: invocation.turns.map(({ from, to }) => ({ from, to })),
    end: invocation.end?.cause ?? null,
    // They go to the document only at the end.
    calls: invocation.endedAt === null ? countsOf(runs.callsOf(invocation.id)) : invocation.calls,
    session: sessionOf(invocation, kept, looks),
    delegations: invocation.delegations.map(({ agent, profile, session, from, to, outcome }) => ({
      agent,
      model: profile?.model ?? null,
      session: session?.session ?? null,
      from,
      to,
      outcome,
    })),
  });

  function occurrenceOf(run: Run, occurrence: Occurrence, looks: Looks): RecordedOccurrence {
    const { position, step, spent, result, attempt, session } = occurrence;
    const own = run.invocations.filter((each) => each.position === position);
    return {
      step,
      state: stateOf(run, occurrence, runs.restriction()),
      spent,
      result: result?.output ?? null,
      acceptedAt: result?.acceptedAt ?? null,
      attempts: Array.from({ length: attempt }, (_, index) => ({
        number: index + 1,
        invocations: own
          .filter((each) => each.attempt === index + 1)
          .map((each) => invocationOf(each, session, looks)),
      })),
    };
  }

  function runOf(found: FoundRun, looks: Looks): RecordedRun {
    if ("damaged" in found) return { run: found.id, unreadable: true };
    const { id, run } = found;
    const { request, startedAt, finishedAt, occurrences } = run;
    return {
      run: id,
      unreadable: false,
      definition: request.definition,
      process: request.process,
      entry: "implement",
      state: stateOfRun(run),
      startedAt,
      finishedAt,
      spent: spentOf(run),
      occurrences: occurrences.map((each) => occurrenceOf(run, each, looks)),
    };
  }

  return {
    async read({ unit }) {
      const looks = new Map<string, Awaited<ReturnType<LookAtSession>>>();
      for (;;) {
        // No `await` until the answer: all of it is of the same moment, whatever goes on.
        const found = runs.ofUnit(unit);
        if (found.length === 0) return { kind: "unknown-unit" };
        const digests = found
          .flatMap((each) => ("run" in each ? each.run.occurrences : []))
          .flatMap(({ session }) => session?.digest ?? []);
        const unknown = digests.filter((digest) => !looks.has(digest));
        if (unknown.length === 0)
          return { kind: "read", runs: found.map((each) => runOf(each, looks)) };
        for (const digest of unknown) looks.set(digest, await lookAtSession(digest));
      }
    },
  };
}
