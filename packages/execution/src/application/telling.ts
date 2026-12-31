import { oweStops } from "../domain/events.ts";
import type { Restriction } from "../domain/recording.ts";
import type { Run } from "../domain/run.ts";
import { dateStates } from "../domain/situation.ts";
import type { RunRepository } from "./ports.ts";

/**
 * Whoever changes a run through it records, in the same transaction, what follows from any change: since when each activity is as it is, and what
 * became of the stops, which somebody has to hear. No change has to remember it.
 */
export function noticing(runs: RunRepository, now: () => string): RunRepository {
  const notice = (next: Run, before: Run, restriction: Restriction) =>
    oweStops(dateStates(next, before, restriction, now), before.stops, now);
  return {
    ...runs,
    create: (run, first) => runs.create(run, oweStops(first, [], now)),
    update: (run, decide, records) =>
      runs.update(
        run,
        (current, restriction) => notice(decide(current, restriction), current, restriction),
        records,
      ),
    act(run, act, decide) {
      const restriction = runs.restriction();
      return runs.act(run, act, (current) => {
        const decided = decide(current);
        return { ...decided, run: notice(decided.run, current, restriction) };
      });
    },
  };
}
