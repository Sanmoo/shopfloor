import type { OperatingCondition } from "@factory/administration/api/operating-condition";
import type { ChangeSituation } from "@factory/engineering/api/change-situation";
import type {
  DamagedWork,
  KnownWork,
  WorkSituation,
  WorkStep,
  WorkSummary,
} from "../api/work-situation.ts";
import { commandLine } from "../domain/texts/command.ts";
import { noticesShown, type Takes, refOf } from "../domain/ticket/situation.ts";
import type { Ticket } from "../domain/ticket/ticket.ts";
import { isContesting, mayAskSlot } from "../domain/work/contest.ts";
import { receivers } from "../domain/work/debts.ts";
import { totalSpent } from "../domain/work/due.ts";
import { isRetaining } from "../domain/work/outcome.ts";
import {
  balanceShown,
  brokenStep,
  needsPersonSince,
  outcomeShown,
  queueOf,
  restrictionsShown,
  stepOf,
  stepOfStart,
  stepsShown,
  unreadReview,
  workForms,
} from "../domain/work/situation.ts";
import { dueTo, isMerged, keyOf, type Merge, type Work } from "../domain/work/work.ts";
import { later } from "../domain/trouble.ts";
import type { Ask } from "./ask.ts";
import type { createControl } from "./control.ts";
import { contestObject, debtsTo, ofStart, ofWork } from "./objects.ts";
import type { CycleRecords, TicketRepository, WorkRepository } from "./ports.ts";
import { standingOf } from "./standing.ts";
import { takesOf } from "./takes.ts";

/** What the work loop says of one operation that broke, and that it tries again. */
type Broken = {
  readonly object: string;
  readonly operation: string;
  readonly times: number;
  readonly nextAt: string;
};
type Known = Extract<Awaited<ReturnType<ChangeSituation["read"]>>, { readonly kind: "known" }>;
/** What was recorded at one moment. */
type Found = { readonly unit: string; readonly work: Work; readonly ticket: Ticket };
/** The Works that may ask for a slot now, in order, as the team knows them. */
type Line = readonly { readonly unit: string; readonly name: string }[];

/**
 * What the Factory knows of a Work, from the records. Engineering, also from its own, is only asked about one that waits for the review, and about one
 * that ended without saving everything: nobody tells Steering when somebody reads the first, or saves the second.
 */
export function createWorkSituation(deps: {
  readonly tickets: TicketRepository;
  readonly records: CycleRecords;
  readonly works: WorkRepository;
  readonly control: Pick<ReturnType<typeof createControl>, "foresee">;
  readonly operatingCondition: OperatingCondition;
  readonly engineering: { readonly changeSituation: ChangeSituation };
  readonly ask: Ask;
  readonly stopping: AbortSignal;
  readonly failures: () => readonly Broken[];
  /** Since when the work loop goes on. null: in this process there is none. */
  readonly startedAt: () => string | null;
  /** Whether it read the tickets since then. */
  readonly hasRead: () => boolean;
  readonly now: () => string;
}): WorkSituation {
  const { tickets, works, control, now } = deps;

  async function look() {
    const check = async (act: "accept" | "start") =>
      (await deps.operatingCondition.check({ act })).kind === "withheld";
    return { isHeld: await check("accept"), isStopping: await check("start") };
  }
  type Look = Awaited<ReturnType<typeof look>>;

  /** null: the record of the Work, or of its ticket, cannot be read. */
  function together(unit: string, work: Work | "damaged"): Found | null {
    if (work === "damaged") return null;
    const ticket = tickets.find(work.ticket);
    const isLost = work.status !== "ended" && standingOf(deps, unit, work) === null;
    return typeof ticket === "object" && !isLost ? { unit, work, ticket } : null;
  }

  function lineUp(): Line {
    return works.contesting().flatMap((unit) => {
      const found = together(unit, works.find(unit)!);
      if (found === null || !mayAskSlot(found.work, now())) return [];
      return { unit, name: `${found.ticket.page.reference} w${found.work.cycle}` };
    });
  }

  /** What Engineering has of it now. null: it does not say, or what is recorded here is all that there is to show. */
  async function changeOf({ unit, work }: Found): Promise<Known | null> {
    const isReviewed = work.shown.code === "waits-review";
    if (!isReviewed && !(work.status === "ended" && isRetaining(work))) return null;
    try {
      const change = await deps.ask(deps.stopping, `the situation of the Work ${unit}`, () =>
        deps.engineering.changeSituation.read({ unit }),
      );
      return change?.kind === "known" ? change : null;
    } catch {
      // Who evaluates the Work asks the same, and the team reads there that it fails.
      return null;
    }
  }

  function statusOf({ work }: Found, change: Known | null, { isStopping }: Look) {
    const startedAt = deps.startedAt();
    if (work.shown.code !== "waits-review" || isStopping || startedAt === null) return work.shown;
    const since = later(startedAt, work.shown.since);
    const text = change && unreadReview(change.readAt, since, now());
    return text === null ? work.shown : { ...work.shown, text };
  }

  function retainedSince({ work }: Found, change: Known | null): string | null {
    if (work.status !== "ended" || !isRetaining(work)) return null;
    const [oldest] = (change?.episodes ?? []).map(({ openedAt }) => openedAt).toSorted();
    if (oldest !== undefined) return oldest;
    // Until it hears of the end, Engineering may still have to open one.
    const isHeard = dueTo(work, "engineering") === undefined;
    return change !== null && isHeard ? null : work.endedAt;
  }

  /** The ones of the ticket are of the unit that it has open. */
  const noticesOf = (found: Found, takes: Takes) =>
    found.ticket.open?.unit === found.unit ? noticesShown(found.ticket, takes) : [];

  function queueIn({ unit, work, ticket }: Found, line: Line, { isStopping }: Look) {
    const index = line.findIndex((each) => each.unit === unit);
    const isOpen = ticket.open?.unit === unit;
    const all = isOpen ? ticket.notices.open : [];
    return queueOf(work, {
      position: index === -1 ? null : index + 1,
      first: line[0]?.name ?? "",
      notices: all.map(({ number, about }) => ({ number, code: about.facts.code })),
      ticket: ticket.page.reference,
      isStopping,
      isBlind: deps.startedAt() !== null && !deps.hasRead(),
      broken: brokenOnTheWay(unit, work)[0],
      now: now(),
    });
  }

  /** The ones of these operations that break in the work loop. */
  function brokenAmong(
    named: readonly (readonly [object: string, operation: string, step: WorkStep])[],
  ): KnownWork["steps"] {
    const all = deps.failures();
    return named.flatMap(([object, operation, step]) => {
      const broken = all.find((each) => each.object === object && each.operation === operation);
      return broken ? brokenStep(step, broken) : [];
    });
  }
  const brokenDebts = (unit: string, work: Work) =>
    brokenAmong(
      receivers.flatMap((receiver) => {
        const due = dueTo(work, receiver);
        const step = due && stepOf(due);
        return step ? [[debtsTo(unit, receiver), `pay ${keyOf(due)}`, step] as const] : [];
      }),
    );
  /** What keeps a run from beginning. One that asks for a slot stops all of them: nobody else is asked about until it is known who got it. */
  const brokenOnTheWay = (unit: string, work: Work) =>
    brokenAmong([
      [`${ofWork}${unit}`, "evaluate", "read-change"],
      ...(isContesting(work) ? [[contestObject, "choose", "slot"] as const] : []),
      ...(work.start
        ? [[`${ofStart}${work.start.run}`, "advance", stepOfStart(work)] as const]
        : []),
    ]);

  async function summaryOf(
    unit: string,
    work: Work | "damaged",
    line: Line,
    seen: Look,
  ): Promise<WorkSummary | DamagedWork> {
    const found = together(unit, work);
    if (found === null) return { unit, unreadable: true };
    const { cycle, pullRequest } = found.work;
    const change = await changeOf(found);
    return {
      unit,
      ticket: refOf(found.work.ticket, found.ticket),
      cycle,
      queue: queueIn(found, line, seen),
      outcome: outcomeShown(found.work),
      spent: totalSpent(found.work),
      // While the Installation stops nobody evaluates it, and the recorded one may be still to come.
      pullRequest: pullRequest ?? change?.pullRequest ?? null,
      notices: noticesOf(found, takesOf(control, found, seen.isHeld)),
      status: statusOf(found, change, seen),
      retainedSince: retainedSince(found, change),
    };
  }

  return {
    async read({ unit }) {
      const seen = await look();
      const work = works.find(unit);
      if (work === undefined) return { kind: "unknown" };
      const found = together(unit, work);
      if (found === null) return { kind: "unreadable" };
      const { ticket } = found;
      const { cycle, currentRun, limits, integration } = found.work;
      const { reference } = ticket.page;
      const takes = takesOf(control, found, seen.isHeld);
      const merge = isMerged(found.work) ? (integration as Merge) : null;
      const { pullRequest, branch } = merge ?? { pullRequest: 0, branch: null };
      return {
        kind: "known",
        ticket: refOf(found.work.ticket, ticket),
        cycle,
        outcome: outcomeShown(found.work),
        currentRun: currentRun && currentRun.run,
        restrictions: restrictionsShown(found.work),
        queue: queueIn(found, lineUp(), seen),
        limits,
        spent: totalSpent(found.work),
        balance: balanceShown(found.work),
        steps: [
          ...stepsShown(found.work, now()),
          ...brokenDebts(unit, found.work),
          ...brokenOnTheWay(unit, found.work),
        ],
        strayIntegration: branch === null ? null : { pullRequest, branch },
        discards: [],
        acts: [
          ...noticesOf(found, takes).flatMap(({ acts }) => acts),
          ...workForms.filter((form) => takes(form)).map((form) => commandLine(reference, form)),
        ],
        status: statusOf(found, await changeOf(found), seen),
      };
    },

    async list({ state, limit }) {
      const seen = await look();
      const isOfPerson = state === "needs-person";
      const listed = isOfPerson
        ? works.listed("may-need-person", null)
        : works.listed(state, limit);
      const line = state === "ended" ? [] : lineUp();
      const all = await Promise.all(
        listed.map(({ unit, work }) => summaryOf(unit, work, line, seen)),
      );
      if (!isOfPerson) return { kind: "read", works: all };
      const waiting = all
        .flatMap((summary) => {
          const since = needsPersonSince(summary);
          return since === null ? [] : { summary, since };
        })
        .toSorted((one, other) => one.since.localeCompare(other.since))
        .map(({ summary }) => summary);
      return { kind: "read", works: waiting.slice(0, limit ?? undefined) };
    },
  };
}
