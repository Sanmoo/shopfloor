import { nameOf, type Source } from "./source.ts";
import { type Fact, inconclusive, type Reading } from "./ticket/observation.ts";
import { isObserved, type Ticket } from "./ticket/ticket.ts";
import { later, secondsAfter, type Trouble } from "./trouble.ts";

/** The last reading of GitHub. What a ticket lacks to be known is here, and not in it. */
export type Cycle = {
  /** null: none did yet. The rest is of the last one that ended, which may be an earlier one. */
  readonly startedAt: string | null;
  readonly endedAt: string | null;
  /** The version whose sources it read. */
  readonly definition: string | null;
  /** Of the whole reading. The one of a source alone is in the source. */
  readonly trouble: Trouble | null;
  /** By the ticket: the ones about which GitHub said nothing. `retryAt` is of the reading of that ticket alone. */
  readonly unread: Readonly<Record<string, Trouble>>;
  /** The quota is low: only what is already observed is read. */
  readonly isDiscoverySuspended: boolean;
};

export const noCycle: Cycle = {
  startedAt: null,
  endedAt: null,
  definition: null,
  trouble: null,
  unread: {},
  isDiscoverySuspended: false,
};

/** Of the ones that a Configuration may ask for, in seconds. */
export const shortestCadence = 60;

/** When the next one starts, or null if it is time. `cadence`: in seconds. */
export function nextCycle(
  { startedAt, trouble }: Cycle,
  cadence: number,
  now: string,
): string | null {
  // One that starts in the future was recorded before the clock went back.
  if (startedAt === null || startedAt > now) return null;
  const next = later(secondsAfter(startedAt, cadence), trouble?.retryAt ?? startedAt);
  return next > now ? next : null;
}

const failed = ({ isLimited, retryAt }: Trouble) =>
  isLimited
    ? ({ kind: "rate-limited", until: retryAt } as const)
    : ({ kind: "batch-failed", retryAt } as const);

/** What is known now of a ticket. `source`: undefined when nobody reads it. */
export function readingOf(
  id: string,
  { observation }: Ticket,
  { trouble: ofAll, unread }: Cycle,
  source: Source | undefined,
): Reading {
  const trouble = ofAll ?? source?.trouble;
  if (trouble) return failed(trouble);
  return source === undefined || Object.hasOwn(unread, id) ? { kind: "item-unread" } : observation;
}

/** When a ticket was last read. */
export function readAtOf(
  id: string,
  ticket: Ticket,
  { trouble: ofAll, unread, endedAt }: Cycle,
  source: Source | undefined,
): string {
  const { item, sentAt } = ticket.observation;
  // Nobody reads the others: what is known of them is as old as it is.
  if (!isObserved(ticket) || item.kind === "gone" || source === undefined) return sentAt;
  const trouble = ofAll ?? source.trouble ?? unread[id];
  const last = trouble ? trouble.readAt : endedAt;
  // The entry reads it too, and a cycle that did not change anything records nothing in it.
  return last === null ? sentAt : later(last, sentAt);
}

/** What the last cycle says of a source. */
export function sourceShown(source: Source, cycle: Cycle) {
  const trouble = cycle.trouble ?? source.trouble;
  const last = trouble ? trouble.readAt : cycle.endedAt;
  const problem: Fact | null = trouble && inconclusive(failed(trouble));
  return {
    source: nameOf(source),
    readAt: source.found && last,
    problem,
    discoverySuspended: cycle.isDiscoverySuspended,
  };
}

type Size = { readonly works: number; readonly tickets: number; readonly sources: number };
/** Points in an hour, with a cycle a minute: twice what was measured, except without any ticket. */
const ceilings: readonly (Size & { readonly points: number })[] = [
  { works: 0, tickets: 0, sources: 1, points: 60 },
  { works: 3, tickets: 20, sources: 1, points: 120 },
  { works: 34, tickets: 44, sources: 11, points: 120 },
  { works: 100, tickets: 110, sources: 25, points: 360 },
];

/** Of the smallest scenario that is large enough, or null if none is. */
export const ceilingOf = ({ works, tickets, sources }: Size): number | null =>
  ceilings.find(
    (scenario) =>
      works <= scenario.works && tickets <= scenario.tickets && sources <= scenario.sources,
  )?.points ?? null;
