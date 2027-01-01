import type { OperatingCondition } from "@factory/administration/api/operating-condition";
import type { PollingCadence } from "@factory/administration/api/polling-cadence";
import type { DefinitionContent } from "@factory/definition/api/definition-content";
import { ceilingOf, nextCycle } from "../domain/cycle.ts";
import { areSame, labelOf, type Source } from "../domain/source.ts";
import { newTicket, observed, type Sighting, ticketId } from "../domain/ticket/ticket.ts";
import { isDue, secondsAfter, type Trouble, troubled, type Try } from "../domain/trouble.ts";
import { divide, type Group, type Known, type ReadGroup, readGroup, settleAll } from "./groups.ts";
import type { CycleRecords, ReadItem, TicketRepository, Tracker } from "./ports.ts";
import { currentSources, type Definition, readDefinition } from "./sources.ts";

export type Found = Extract<ReadItem, { kind: "found" }>;
type Recording = {
  readonly sources: readonly Source[];
  readonly unread: Map<string, Trouble>;
  /** When the cycle before this one started. */
  readonly last: string | null;
  readonly attempt: Try;
  readonly signal: AbortSignal;
};

/** `source`: the repository that the ticket is of. */
export const sightingOf = (item: Found, source: number) => {
  const { sentAt, page, isOpen, hasSubIssues, labels } = item;
  const isInSource = item.repository === source;
  const seen = { kind: "found", isOpen, isInSource, hasSubIssues, labels } as const;
  return { observation: { kind: "observed", sentAt, item: seen }, page } as const;
};

/** One cycle: finds the tickets that ask to enter, and records what changed in the ones that are observed. Nobody else records an observation, except the entry. */
export function createObserve(deps: {
  readonly tickets: TicketRepository;
  readonly records: CycleRecords;
  readonly tracker: Tracker;
  readonly operatingCondition: OperatingCondition;
  readonly pollingCadence: PollingCadence;
  readonly definitionContent: DefinitionContent;
  readonly now: () => string;
}): (signal: AbortSignal) => Promise<{ readonly waitSeconds: number } | undefined> {
  const { tickets, records, tracker, operatingCondition, pollingCadence, now } = deps;

  /** Reads the ticket again: the work loop may have followed it while GitHub answered. */
  function record(id: string, seen: Sighting, sources: readonly Source[]) {
    const ticket = tickets.find(id);
    if (ticket === undefined || ticket === "damaged") return ticket;
    const next = observed(ticket, seen, { label: labelOf(sources, ticket.source), now: now() });
    if (next !== ticket) tickets.update(id, () => next);
    return next;
  }

  function recordDiscovered(item: Found, createdAt: string, sources: readonly Source[]) {
    const { node, number, repository: source } = item;
    const id = ticketId(source, item.issue);
    const seen = sightingOf(item, source);
    if (record(id, seen, sources) !== undefined) return;
    const ticket = newTicket({ source, node, number, createdAt }, seen, labelOf(sources, source));
    if (ticket.asksToEnter) tickets.create(id, ticket);
  }

  /** `unread`: what the cycle knows of the tickets without an answer. What was known of them stays in each one. */
  async function recordGroup(
    { batch, known, createdAt }: ReadGroup,
    { sources, unread, last, attempt, signal }: Recording,
  ) {
    const { startedAt, readAt } = attempt;
    const byNode = new Map(known.map((one) => [one.ticket.node, one]));

    async function readMissing({ id, ticket }: Known, trouble: Trouble) {
      const came = batch.sources.find((one) => one?.repository.number === ticket.source);
      if (!came || !isDue(trouble, startedAt, last)) return;
      const { name } = came.repository;
      const answer = await tracker.readMissing({ name, number: ticket.number, signal });
      if (answer.kind !== "gone") {
        unread.set(id, troubled(trouble, answer, attempt));
        return;
      }
      const { sentAt } = answer;
      const observation = { kind: "observed", sentAt, item: { kind: "gone" } } as const;
      record(id, { observation, page: null }, sources);
      unread.delete(id);
    }

    await Promise.all(
      batch.items.map(async (item) => {
        const one = byNode.get(item.node);
        if (one === undefined) {
          if (item.kind === "found") recordDiscovered(item, createdAt.get(item.node)!, sources);
          return;
        }
        const { id, ticket } = one;
        if (item.kind === "found" && ticketId(ticket.source, item.issue) === id) {
          record(id, sightingOf(item, ticket.source), sources);
          unread.delete(id);
          return;
        }
        const trouble = unread.get(id) ?? {
          failures: 0,
          retryAt: startedAt,
          isLimited: false,
          readAt,
        };
        unread.set(id, trouble);
        if (item.kind === "missing") await readMissing(one, trouble);
      }),
    );
  }

  /** `cadence`: in seconds. */
  async function cycle(definition: Definition | null, cadence: number, signal: AbortSignal) {
    const before = records.cycle();
    const startedAt = now();
    const next = secondsAfter(startedAt, cadence);
    const { readAt } = before.trouble ?? { readAt: before.endedAt };
    const attempt = { startedAt, next, readAt };
    // A fall from here on does not start another cycle before its time, nor waits for an instant that the clock went away from.
    const still = before.trouble && { ...before.trouble, retryAt: next };
    records.saveCycle({ ...before, startedAt, trouble: still });
    const seen = definition ? definition.version : before.definition;
    const sources = currentSources(deps, definition, before.definition);
    const { shared, alone } = divide(sources, tickets.observed(), before, startedAt);
    const canDiscover = definition !== null;
    const isSuspended = before.isDiscoverySuspended;
    const read = (group: Group) => readGroup(tracker, group, { canDiscover, isSuspended, signal });
    const [ofShared, ofAlone] = await Promise.all([
      Promise.all(shared.map(read)),
      Promise.all(alone.map(read)),
    ]);
    const { sources: after, trouble } = settleAll(
      sources,
      { shared: ofShared, alone: ofAlone },
      before.trouble,
      attempt,
    );
    const unread = new Map(Object.entries(before.unread));
    const last = before.startedAt;
    const all = [...ofShared, ...ofAlone];
    for (const group of all)
      await recordGroup(group, { sources: after, unread, last, attempt, signal });
    // What a stop cut is not a failure. What came before it is recorded.
    if (signal.aborted) return;

    const known = tickets.observed();
    const ids = new Set(known.map(({ id }) => id));
    const quotas = all.map(({ batch }) => batch.isQuotaLow);
    const endedAt = now();
    const recorded = {
      startedAt,
      endedAt,
      definition: seen,
      trouble,
      unread: Object.fromEntries([...unread].filter(([id]) => ids.has(id))),
      isDiscoverySuspended:
        quotas.includes(true) || (before.isDiscoverySuspended && !quotas.includes(false)),
    };
    // Together, and after the tickets: none may count as read because its source works again.
    records.saveCycle(recorded, areSame(after, records.sources()) ? undefined : after);
    const hourlyCeiling = ceilingOf({
      works: known.filter(({ ticket }) => ticket.open !== null).length,
      tickets: known.length,
      sources: after.length,
    });
    tracker.cycleEnded({ startedAt, endedAt, hourlyCeiling });
  }

  return async (signal) => {
    const { kind } = await operatingCondition.check({ act: "observe" });
    if (kind === "withheld") return { waitSeconds: 60 };
    const cadence = await pollingCadence.current();
    if (cadence.kind === "not-configured") return { waitSeconds: 60 };
    const instant = now();
    const next = nextCycle(records.cycle(), cadence.seconds, instant);
    // Not all of it at once: this wait stops while the machine sleeps.
    if (next !== null)
      return {
        waitSeconds: Math.min(60, Temporal.Instant.from(instant).until(next).total("seconds")),
      };
    await cycle(await readDefinition(deps.definitionContent), cadence.seconds, signal);
    return undefined;
  };
}
