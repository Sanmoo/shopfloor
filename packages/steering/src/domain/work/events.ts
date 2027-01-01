import type { Limit } from "../commands/command.ts";
import { withLimits } from "./due.ts";
import type { KnownRun, Over, RunEnd, Retained, Stop } from "./run.ts";
import { knownRun, owing, runOver, type Work, withRun } from "./work.ts";

export type EventHead = { readonly run: string; readonly number: number };

/** `follow`: what the event changes, only if it is new. `work` itself if it is not. */
function hear(
  work: Work,
  { run, number }: EventHead,
  follow: (work: Work, known: KnownRun) => Work,
): Work {
  const known = knownRun(work, run);
  if (number <= known.heard) return work;
  const next = { ...known, heard: number };
  return follow(withRun(work, next), next);
}

/** The same, for what does not matter any more when the run is over. */
const hearCurrent = (
  work: Work,
  head: EventHead,
  follow: (work: Work, known: KnownRun) => Work,
): Work => hear(work, head, (next, known) => (known.over === null ? follow(next, known) : next));

/** One that is known gives place to what it says now. */
export const stopOpened = (work: Work, head: EventHead, stop: Stop): Work =>
  hearCurrent(work, head, (next, known) => {
    const isSame = (each: KnownRun["stops"][number]) => each.stop.stop === stop.stop;
    const stops = known.stops.some(isSame)
      ? known.stops.map((each) => (isSame(each) ? { ...each, stop } : each))
      : [...known.stops, { stop, act: null }];
    return withRun(next, { ...known, stops });
  });

export const stopResolved = (work: Work, head: EventHead, stop: string): Work =>
  hearCurrent(work, head, (next, known) =>
    withRun(next, { ...known, stops: known.stops.filter((each) => each.stop.stop !== stop) }),
  );

/** Execution fixed another limit in the stop. It tells so too, but whoever gives a command before that counts with it. */
export function limitFixed(
  work: Work,
  { run, stop }: { readonly run: string; readonly stop: string },
  limit: Limit,
): Work {
  const known = knownRun(work, run);
  const causesOf = ({ causes }: Stop) =>
    causes.map(({ limits, ...cause }) => ({
      ...cause,
      limits: limits && withLimits(limits, [limit]),
    }));
  const stops = known.stops.map((each) =>
    each.stop.stop === stop
      ? { ...each, stop: { ...each.stop, causes: causesOf(each.stop) } }
      : each,
  );
  return withRun(work, { ...known, stops });
}

export const environmentNeeded = (work: Work, head: EventHead, need: string): Work =>
  hearCurrent(work, head, (next, known) => withRun(next, { ...known, need }));

/** Also of a run that is over: nobody else ends the allocation. */
export const environmentReleased = (work: Work, head: EventHead, allocation: string): Work =>
  hear(work, head, (next, known) => {
    const inUse = known.allocation === allocation ? null : known.allocation;
    const released = withRun(next, { ...known, allocation: inUse });
    return owing(released, { to: "resources", kind: "end-allocation", allocation });
  });

/** The last event of the run. It says what became of its allocation, also when it was known that the run was over. */
export const runEnded = (
  work: Work,
  head: EventHead,
  over: Over,
  {
    end = null,
    retained = null,
  }: { readonly end?: RunEnd | null; readonly retained?: Retained | null },
): Work =>
  hear(work, head, (next, { run, allocation }) => {
    const closed = runOver(next, run, over);
    const ending = { end, retained };
    const told = withRun(closed, { ...knownRun(closed, run), allocation: null, ending });
    // Resources keeps a sandbox for as long as there is something in it that nobody saved or gave up, and its slot with it.
    return allocation === null
      ? told
      : owing(told, { to: "resources", kind: "end-allocation", allocation });
  });
