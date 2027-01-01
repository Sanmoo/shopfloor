import type { Stop } from "./run.ts";
import { type Work, knownRun, owing, withRun } from "./work.ts";

/** What holds a stop for now, and goes away without the team. */
export type Passing = {
  /** The run may go on, as Execution and Engineering would hear. */
  readonly isAuthorized: boolean;
  /** The Installation lets something be sent. */
  readonly mayAct: boolean;
};
const waitsFor: ReadonlyMap<string, keyof Passing> = new Map([
  ["not-authorized", "isAuthorized"],
  ["authorization-inconclusive", "isAuthorized"],
  ["operating-condition", "mayAct"],
]);

const waitOf = ({ fact, acts }: Stop["causes"][number]): keyof Passing | undefined =>
  acts.includes("checkAgain") ? waitsFor.get(fact.code) : undefined;

/** Nobody has to do anything for what stopped the current run: the Factory checks it again when its time comes, or is about to. */
export function goesOnAlone(work: Work): boolean {
  const { stops } = knownRun(work, work.currentRun!.run);
  const isChecking = (act: string) =>
    work.debts.queue.some((debt) => debt.kind === "check-again" && debt.act === act);
  const goesOn = ({ stop, act }: (typeof stops)[number]) =>
    stop.causes.every((cause) => waitOf(cause) !== undefined) && (act === null || isChecking(act));
  return stops.length > 0 && stops.every(goesOn);
}

/** The stops of the current run with a cause that passed. Each one is checked again by itself only once. */
export function passedStops(work: Work, now: Passing): readonly string[] {
  if (work.currentRun === null) return [];
  return knownRun(work, work.currentRun.run).stops.flatMap(({ stop, act }) => {
    const waits = stop.causes.flatMap((cause) => waitOf(cause) ?? []);
    return act === null && waits.length > 0 && waits.every((wait) => now[wait]) ? stop.stop : [];
  });
}

/** The identity of each act is recorded together with the debt. */
export const checkingAgain = (work: Work, now: Passing, newId: () => string): Work =>
  passedStops(work, now).reduce((next, stop) => {
    const { run } = work.currentRun!;
    const act = newId();
    const known = knownRun(next, run);
    const stops = known.stops.map((each) => (each.stop.stop === stop ? { ...each, act } : each));
    const debt = { to: "execution", kind: "check-again", run, stop, act } as const;
    return owing(withRun(next, { ...known, stops }), debt);
  }, work);
