import type { KnownRun, RunSituation } from "../api/run-situation.ts";
import type { Restriction } from "../domain/recording.ts";
import type { Occurrence, Run } from "../domain/run.ts";
import { delayOf, stateOf, stateOfRun } from "../domain/situation.ts";
import { spentOf } from "../domain/stops.ts";
import type { RunRepository } from "./ports.ts";
import type { Quotas } from "./quotas.ts";

export function createRunSituation({
  runs,
  quotas,
}: {
  readonly runs: RunRepository;
  readonly quotas: Quotas;
}): RunSituation {
  function situationOf(run: Run, occurrence: Occurrence, restriction: Restriction) {
    const { position, step, since, waiting } = occurrence;
    const state = stateOf(run, occurrence, restriction);
    function delay(): KnownRun["occurrences"][number]["delay"] {
      if (state === "due") {
        const known = delayOf(run, occurrence, restriction);
        return known && { ...known, until: null };
      }
      // A limit that ended in the meantime stops it too, and it still has no model.
      if ((state !== "waiting" && state !== "stopped") || waiting?.kind !== "quota") return null;
      const known = quotas.delay(waiting.models);
      return known && { ...known, since: waiting.since };
    }
    return { position, step, state, since, delay: delay() };
  }

  return {
    async read({ run: id }) {
      const found = runs.look(id);
      if (!found) return { kind: "unknown-run" };
      if ("damaged" in found) return { kind: "unreadable" };
      const { run } = found;
      const restriction = runs.restriction();
      return {
        kind: "known",
        state: stateOfRun(run),
        spent: spentOf(run),
        occurrences: run.occurrences.map((each) => situationOf(run, each, restriction)),
        // Nobody resolves them any more.
        stops: run.outcome === null ? run.stops : [],
        native: run.occurrences.flatMap(({ publication }) =>
          publication?.answer ? [{ operation: "publish", answer: publication.answer.kind }] : [],
        ),
      };
    },
  };
}
