import type { RunEndings } from "../api/run-endings.ts";
import type { RunEnd, Spent, Stop } from "../api/types.ts";

/** Who hears of what happens to a run. */
export type Consumer = "steering" | "engineering";
type Happened =
  | { readonly kind: "stop-opened"; readonly stop: Stop }
  | { readonly kind: "stop-resolved"; readonly stop: string }
  | { readonly kind: "environment-needed"; readonly need: string }
  | { readonly kind: "environment-released"; readonly allocation: string }
  | { readonly kind: "concluded"; readonly end: RunEnd; readonly spent: Spent }
  | {
      readonly kind: "ended";
      readonly spent: Spent;
      readonly retained: Parameters<RunEndings["ended"]>[0]["retained"];
    };
/** `owedTo`: who did not confirm it yet. Once everybody did, nobody needs it. */
export type OwedEvent = {
  readonly number: number;
  readonly at: string;
  readonly owedTo: readonly Consumer[];
} & Happened;

/** What others have to know of a run. */
export type Owing = {
  /** The number of the last thing that somebody had to know. 0: none did. */
  readonly lastEvent: number;
  /** The ones that somebody did not confirm yet, in order. */
  readonly owed: readonly OwedEvent[];
};

/** Goes in the same change as what happened. */
export function owe<Known extends Owing>(run: Known, at: string, happened: Happened): Known {
  const isEnd = happened.kind === "concluded" || happened.kind === "ended";
  const number = run.lastEvent + 1;
  const owedTo: readonly Consumer[] = isEnd ? ["steering", "engineering"] : ["steering"];
  return { ...run, lastEvent: number, owed: [...run.owed, { number, at, owedTo, ...happened }] };
}

/** The first one that it did not confirm. undefined: none. */
export const nextOwed = ({ owed }: Owing, consumer: Consumer): OwedEvent | undefined =>
  owed.find(({ owedTo }) => owedTo.includes(consumer));

export const confirmed = <Known extends Owing>(
  run: Known,
  consumer: Consumer,
  number: number,
): Known => ({
  ...run,
  owed: run.owed
    .map((each) =>
      each.number === number
        ? { ...each, owedTo: each.owedTo.filter((other) => other !== consumer) }
        : each,
    )
    .filter(({ owedTo }) => owedTo.length > 0),
});

/** How many times a defect repeated is in the record, and is not news. */
const saidBy = ({ causes }: Stop) =>
  JSON.stringify(causes, (key, value: unknown) => (key === "times" ? undefined : value));

/** Owes what became of the stops since `before`, the ones of before the change. The end of the run was the last thing that anybody had to know. */
export function oweStops<
  Known extends Owing & { readonly stops: readonly Stop[]; readonly outcome: string | null },
>(run: Known, before: readonly Stop[], now: () => string): Known {
  if (run.stops === before || run.outcome !== null) return run;
  const resolved = before.filter(({ stop }) => run.stops.every((each) => each.stop !== stop));
  const told = resolved.reduce(
    (current, { stop }) => owe(current, now(), { kind: "stop-resolved", stop }),
    run,
  );
  return run.stops.reduce((current, stop) => {
    const known = before.find((each) => each.stop === stop.stop);
    if (known && saidBy(known) === saidBy(stop)) return current;
    return owe(current, known ? now() : stop.openedAt, { kind: "stop-opened", stop });
  }, told);
}
