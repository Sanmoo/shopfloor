import { oweStops } from "../domain/events.ts";
import type { RunRepository } from "./ports.ts";

/** Whoever changes a run through it owes, in the same transaction, what became of its stops. No change has to remember it. */
export const tellingStops = (runs: RunRepository, now: () => string): RunRepository => ({
  ...runs,
  create: (run, first) => runs.create(run, oweStops(first, [], now)),
  update: (run, decide, records) =>
    runs.update(
      run,
      (current, restriction) => oweStops(decide(current, restriction), current.stops, now),
      records,
    ),
  act: (run, act, decide) =>
    runs.act(run, act, (current) => {
      const decided = decide(current);
      return { ...decided, run: oweStops(decided.run, current.stops, now) };
    }),
});
