import { internalFailure, urgent } from "@factory/shared/retry";
import { nextCycle, shortestCadence } from "../domain/cycle.ts";
import { secondsAfter } from "../domain/trouble.ts";
import { agendaOf } from "../domain/ticket/effects.ts";
import { asksNow, evaluationAt } from "../domain/ticket/entry.ts";
import { undecided } from "../domain/ticket/commands.ts";
import { followed, owesFollow } from "../domain/ticket/ticket.ts";
import type { createCarryOut } from "./carry-out.ts";
import type { createCommands } from "./commands.ts";
import type { createContest } from "./contest.ts";
import type { createControl } from "./control.ts";
import type { Known } from "./groups.ts";
import type { createIntegration } from "./integration.ts";
import type { Receiver } from "../domain/work/debts.ts";
import type { createEvaluate } from "./evaluate.ts";
import {
  contestObject,
  debtsTo,
  ofCommand,
  ofIntegration,
  ofEffects,
  ofStart,
  ofTicket,
  ofTicketDebts,
  ofWork,
  ofWorkDebts,
} from "./objects.ts";
import type { createPay } from "./pay.ts";
import type { CycleRecords, TicketRepository, WorkRepository } from "./ports.ts";
import type { createStart } from "./start.ts";
import { readTicket } from "./ticket.ts";
import { readWork } from "./work-record.ts";

const cycleObject = "github-cycle";
const entryObject = "entry/github";
/** Twice the longest cadence. Without a reading for so long, the machine slept, and a label may have gone away. */
const mostSecondsUnread = 30 * 60;
/** The order of the text of an instant is the order of time. */
const compare = (one: string, other: string): number => Number(one > other) - Number(one < other);
/** The ones of the same instant stay as they are: by the identity. */
const byAge = (one: Known, other: Known): number =>
  compare(one.ticket.createdAt, other.ticket.createdAt);
type Instant = Temporal.Instant;
type Waited = Promise<{ readonly waitSeconds: number } | void>;
/** What is due of an object, and when to look again. */
type Plan = {
  readonly due: readonly {
    readonly name: string;
    readonly mark: string;
    readonly series?: typeof urgent;
    readonly run: (signal: AbortSignal) => Waited;
  }[];
  readonly next?: Instant;
};

/** What is pending, for the work loop. */
export function createWork(deps: {
  readonly tickets: TicketRepository;
  readonly records: CycleRecords;
  readonly works: WorkRepository;
  readonly observe: (signal: AbortSignal) => Waited;
  readonly enter: (id: string, signal: AbortSignal) => Waited;
  readonly send: (id: string, effect: string, signal: AbortSignal) => Waited;
  readonly giveBirth: (id: string, unit: string) => void;
  readonly commands: Pick<ReturnType<typeof createCommands>, "run">;
  readonly carryOut: ReturnType<typeof createCarryOut>;
  readonly control: ReturnType<typeof createControl>;
  readonly evaluate: ReturnType<typeof createEvaluate>;
  readonly debts: ReturnType<typeof createPay>;
  readonly integration: ReturnType<typeof createIntegration>;
  readonly contest: ReturnType<typeof createContest>;
  readonly start: ReturnType<typeof createStart>;
}) {
  const { tickets, records, works, observe, enter, send, control, evaluate, debts } = deps;
  const { contest, start, integration } = deps;
  /** While the Controller was off, a label may have gone away: no run begins before this one reads the tickets. */
  let hasRead = false;
  /** The last ticket was not even evaluated: the Installation is stopping, and the others would hear the same. */
  let isEntryHeld = false;

  const isFresh = (now: Temporal.Instant): boolean =>
    hasRead &&
    now.toString({ fractionalSecondDigits: 3 }) <
      secondsAfter(records.cycle().endedAt!, mostSecondsUnread);

  function planCycle(now: Temporal.Instant) {
    const cycle = records.cycle();
    // The cadence of now may be any other: `observe` asks for it, and waits.
    const next = nextCycle(cycle, shortestCadence, now.toString({ fractionalSecondDigits: 3 }));
    if (next !== null) return { due: [], next: Temporal.Instant.from(next) };
    const run = async (signal: AbortSignal) => {
      const wait = await observe(signal);
      // What the stop cut is not a reading.
      hasRead ||= wait === undefined && !signal.aborted;
      return wait;
    };
    return { due: [{ name: "observe", mark: cycle.startedAt ?? "first", run }] };
  }

  /** The oldest ticket first: the order of admission is the one of the queue. One object, because only one enters at a time. */
  function planEntry(now: Temporal.Instant) {
    const instant = now.toString({ fractionalSecondDigits: 3 });
    const cycle = records.cycle();
    const { startedAt, endedAt, definition } = cycle;
    // During a cycle, an older ticket may be still to come.
    if (endedAt === null || startedAt! > endedAt) return { due: [] };
    const asking = tickets
      .observed()
      .filter(({ ticket }) => asksNow(ticket))
      .map(({ id, ticket }) => ({ id, ticket, at: evaluationAt(ticket, cycle, instant) }))
      .toSorted(byAge);
    const due = asking
      .filter(({ at }) => at === instant)
      .map(({ id, ticket: { observations, evaluation } }) => ({
        name: `enter ${id}`,
        mark: JSON.stringify([observations, definition, endedAt, evaluation?.at]),
        async run(signal: AbortSignal) {
          const wait = await enter(id, signal);
          isEntryHeld = wait !== undefined;
          return wait;
        },
      }))
      .slice(0, isEntryHeld ? 1 : undefined);
    const [next] = asking.flatMap(({ at }) => (at === instant ? [] : (at ?? []))).toSorted(compare);
    return next ? { due, next: Temporal.Instant.from(next) } : { due };
  }

  /** Each effect by its name: one that waits or fails does not hold the others. One object, because only one writes at a time in a ticket. */
  function planEffects(id: string, now: Temporal.Instant) {
    const instant = now.toString({ fractionalSecondDigits: 3 });
    const { due: effects, next } = agendaOf(readTicket(tickets, id), instant);
    const due = effects.map(({ id: effect, steps }) => ({
      name: `send ${effect}`,
      mark: String(steps),
      run: (signal: AbortSignal) => send(id, effect, signal),
    }));
    return next === null ? { due } : { due, next: Temporal.Instant.from(next) };
  }

  function planBirth(id: string) {
    const { unit } = works.toBeBorn().find(({ ticket }) => ticket === id)!;
    return { due: [{ name: "pay", mark: unit, run: async () => deps.giveBirth(id, unit) }] };
  }

  /** What makes it stop goes first: it needs nobody, and a defect of who the evaluation asks does not hold it. */
  function planWork(unit: string) {
    const work = readWork(works, unit);
    const pending = control.pending(unit, work);
    const mark = evaluate.pending(unit, work);
    const controlling = pending && {
      ...pending,
      run: async () => (pending.name === "control" ? control.run(unit) : control.checkAgain(unit)),
    };
    const evaluating = mark && {
      name: "evaluate",
      mark,
      // Who broke may answer again at any time, and until then the Work goes nowhere.
      series: urgent,
      run: (signal: AbortSignal) => evaluate.run(unit, signal),
    };
    return { due: [controlling, evaluating].filter((operation) => !!operation) };
  }

  /** Each one by its name: one that waits, or that failed, does not hold the one that takes its place. */
  function planDebts(place: string) {
    const [unit, receiver] = place.split("/") as [string, Receiver];
    const next = debts.next(unit, receiver)!;
    // Something else of the same look may have put another one first: that one goes out by its own name, or the failures of this one would grow.
    const run = async (signal: AbortSignal) =>
      debts.next(unit, receiver) === next ? await debts.pay(unit, receiver, signal) : undefined;
    const series = debts.isUrgent(unit, receiver) ? urgent : internalFailure;
    return { due: [{ name: `pay ${next}`, mark: next, series, run }] };
  }

  /** One object, because the slots are given one by one, in the order of the queue. */
  function planContest(now: Temporal.Instant) {
    const mark = isFresh(now) ? contest.pending() : null;
    if (mark === null) return { due: [] };
    const run = (signal: AbortSignal) => contest.run(signal);
    return { due: [{ name: "choose", mark, series: urgent, run }] };
  }

  function planStart(run: string, now: Temporal.Instant) {
    const { unit } = works.starting().find((each) => each.run === run)!;
    const mark = isFresh(now) ? start.pending(unit) : null;
    if (mark === null) return { due: [] };
    const advance = (signal: AbortSignal) => start.run(unit, run, signal);
    return { due: [{ name: "advance", mark, series: urgent, run: advance }] };
  }

  function planIntegration(id: string) {
    const pending = integration.pending(id);
    if (pending === null) return { due: [] };
    const { mark, next } = pending;
    if (next !== null) return { due: [], next: Temporal.Instant.from(next) };
    const run = (signal: AbortSignal) => integration.run(id, signal);
    return { due: [{ name: "read", mark, run }] };
  }

  /** Each command by its name, the oldest first: one that fails does not hold the ones that came after it. */
  function planTicket(id: string) {
    const ticket = readTicket(tickets, id);
    const follow = async () => tickets.update(id, followed);
    const following = { name: "follow", mark: String(ticket.observations), run: follow };
    const deciding = undecided(ticket).map(({ id: command }) => ({
      name: `decide ${command}`,
      mark: "decide",
      run: () => deps.commands.run(id, command),
    }));
    return { due: owesFollow(ticket) ? [following, ...deciding] : deciding };
  }

  function planCommand(command: string) {
    const { ticket } = tickets.carrying().find((each) => each.command === command)!;
    const mark = deps.carryOut.pending(ticket, command);
    if (mark === null) return { due: [] };
    const run = (signal: AbortSignal) => deps.carryOut.run(ticket, command, signal);
    return { due: [{ name: "carry-out", mark, run }] };
  }

  const plans: readonly (readonly [prefix: string, plan: (rest: string, now: Instant) => Plan])[] =
    [
      [ofStart, planStart],
      [ofEffects, planEffects],
      [ofCommand, planCommand],
      [ofTicketDebts, planBirth],
      [ofWorkDebts, planDebts],
      [ofIntegration, planIntegration],
      [ofWork, planWork],
      [ofTicket, planTicket],
    ];

  return {
    /** Whether this Controller read the tickets once. */
    hasRead: () => hasRead,

    objects: () => [
      cycleObject,
      entryObject,
      contestObject,
      ...works.starting().map(({ run }) => `${ofStart}${run}`),
      ...tickets.owing().map((id) => `${ofTicket}${id}`),
      ...tickets.carrying().map(({ command }) => `${ofCommand}${command}`),
      ...works.toBeBorn().map(({ ticket }) => `${ofTicketDebts}${ticket}`),
      ...tickets.withEffects().map((id) => `${ofEffects}${id}`),
      ...works.going().map((unit) => `${ofWork}${unit}`),
      ...works
        .owing()
        .flatMap(({ unit, receivers }) => receivers.map((receiver) => debtsTo(unit, receiver))),
      ...works.awaitingReading().map(({ ticket }) => `${ofIntegration}${ticket}`),
    ],

    plan(object: string, now: Temporal.Instant) {
      if (object === cycleObject) return planCycle(now);
      if (object === entryObject) return planEntry(now);
      if (object === contestObject) return planContest(now);
      const [prefix, plan] = plans.find(([each]) => object.startsWith(each))!;
      return plan(object.slice(prefix.length), now);
    },
  };
}
