import type { Epoch } from "@factory/administration/api/epoch";
import type { OperatingCondition } from "@factory/administration/api/operating-condition";
import type { ChangeSituation, KnownChange } from "@factory/engineering/api/change-situation";
import type { RunControl } from "@factory/execution/api/run-control";
import type { Answer, AskedAgain, Check, Checked, Given } from "../domain/commands/given.ts";
import {
  checked,
  leftLine,
  type LeftPullRequest,
  leftNotYet,
  leftSaved,
  mergedLine,
  notRead,
  publicationDone,
  publicationNotYet,
  quotaAgain,
  stepAgain,
} from "../domain/texts/check.ts";
import { commandLine } from "../domain/texts/command.ts";
import { effectSaid, stoppedIn } from "../domain/ticket/check.ts";
import { answered } from "../domain/ticket/commands.ts";
import { tryingAgain } from "../domain/ticket/effects.ts";
import { shownIn } from "../domain/ticket/notices.ts";
import type { Ticket } from "../domain/ticket/ticket.ts";
import { isGivenUp } from "../domain/work/situation.ts";
import { holdsIn } from "../domain/work/status.ts";
import { isMerged, type Work } from "../domain/work/work.ts";
import type { createAskAgain } from "./ask-again.ts";
import type { Ask } from "./ask.ts";
import type { Waited } from "./errand-steps.ts";
import type { createEvaluate } from "./evaluate.ts";
import type { createIntegration } from "./integration.ts";
import type { TicketRepository, WorkRepository } from "./ports.ts";
import { readTicket } from "./ticket.ts";
import { readWork } from "./work-record.ts";

/** A Work of the ticket, with what Engineering says of it. null: it cannot read its record. */
type Seen = { readonly unit: string; readonly work: Work; readonly change: KnownChange | null };

/** One more step, once, of each thing that stopped in a ticket. None of them gets another calendar. */
export function createCheck({
  tickets,
  works,
  integration,
  operatingCondition,
  engineering: { changeSituation },
  execution: { runControl },
  askAgain,
  epoch,
  ask,
  evaluate,
  wake,
  newId,
  now,
}: {
  readonly tickets: TicketRepository;
  readonly works: WorkRepository;
  readonly integration: Pick<ReturnType<typeof createIntegration>, "read">;
  readonly operatingCondition: OperatingCondition;
  readonly engineering: { readonly changeSituation: ChangeSituation };
  readonly execution: { readonly runControl: RunControl };
  readonly askAgain: ReturnType<typeof createAskAgain>;
  readonly epoch: Epoch;
  readonly ask: Ask;
  readonly evaluate: Pick<ReturnType<typeof createEvaluate>, "isHeard">;
  /** Somebody has something new to do for the Work. */
  readonly wake: (unit: string) => void;
  readonly newId: () => string;
  readonly now: () => string;
}) {
  const identity = async () => `${(await epoch.current()).epoch}-${newId()}`;
  const readChange = (unit: string, signal: AbortSignal) =>
    ask(signal, `the situation of the unit ${unit}`, () => changeSituation.read({ unit }));

  /** The ones that Engineering has. undefined: the Controller is stopping. */
  async function look(id: string, signal: AbortSignal): Promise<readonly Seen[] | undefined> {
    const seen: Seen[] = [];
    for (const { unit } of works.ofTicket(id)) {
      const work = readWork(works, unit);
      const change = await readChange(unit, signal);
      if (change === undefined) return undefined;
      if (change.kind !== "unknown-unit")
        seen.push({ unit, work, change: change.kind === "known" ? change : null });
    }
    return seen;
  }

  /** Of the ones that were canceled: if one was merged, the ticket was delivered. */
  async function readPullRequests(
    id: string,
    seen: readonly Seen[],
    signal: AbortSignal,
  ): Promise<readonly Checked[] | undefined> {
    const left = seen.flatMap(({ unit, work, change }) =>
      isLeft(work) && change?.pullRequest
        ? { unit, cycle: work.cycle, number: change.pullRequest.number }
        : [],
    );
    if (left.length === 0) return [];
    const found = await integration.read(id, signal);
    return (
      found &&
      left.map(({ unit, cycle, number }) => {
        const { integration: merge } = readWork(works, unit);
        if (merge !== null && merge !== "undetermined")
          return { line: mergedLine(number, cycle, merge.branch) };
        // The reading brings each one that nobody knew to be merged, and this one is there.
        return { line: leftLine(number, cycle, found.get(unit) as LeftPullRequest) };
      })
    );
  }

  /** undefined: the Controller is stopping. */
  async function askForQuota(
    seen: readonly Seen[],
    signal: AbortSignal,
  ): Promise<readonly Checked[] | undefined> {
    const going = seen.find(({ work }) => work.currentRun !== null && work.start === null);
    if (going === undefined) return [];
    const { run, seen: last } = going.work.currentRun!;
    const answer = await ask(signal, `the quota of the run ${run}`, () =>
      runControl.retryQuota({ run }),
    );
    if (answer === undefined) return undefined;
    // It may have gone on alone just before.
    const wasWaiting = last.doing === "waits-quota" && answer.kind !== "withheld";
    return answer.kind === "accepted" || wasWaiting ? [{ line: quotaAgain }] : [];
  }

  /** With an identity of its own, for Engineering to try again. */
  const asking = async (
    { unit, work }: Seen,
    item: Pick<AskedAgain, "kind" | "of" | "type" | "triedAt" | "losses">,
  ): Promise<AskedAgain> => {
    const id = await identity();
    return { ...item, id, unit, cycle: work.cycle, isAsked: false };
  };
  function toSave(seen: Seen): readonly Promise<Checked>[] {
    const { work, change } = seen;
    // Who works on a run that goes on is who saves it.
    if (change === null || work.currentRun !== null) return [];
    const common = {
      kind: "save-after-run",
      type: null,
      losses: change.losses.length,
    } as const;
    return change.episodes.map(({ episode: of, lastTriedAt: triedAt }) =>
      asking(seen, { ...common, of, triedAt }),
    );
  }
  function toLookAt(seen: Seen): readonly Promise<Checked>[] {
    const { work, change } = seen;
    // The reading of the pull requests already looked for where the one of a canceled Work went.
    const effects = (change?.effects ?? []).filter(
      ({ type }) => type !== "integration" || !isLeft(work),
    );
    return effects.map(({ effect: of, type, lastCheckedAt: triedAt }) =>
      asking(seen, { kind: "look-again", of, type, triedAt, losses: 0 }),
    );
  }

  /** What stopped, in order. Recorded before Engineering is asked for anything. undefined: the Controller is stopping. */
  async function find(id: string, given: Given, signal: AbortSignal): Promise<Check | undefined> {
    const { kind } = await operatingCondition.check({ act: "accept" });
    const isInStop = kind === "withheld";
    const seen = await look(id, signal);
    if (seen === undefined) return undefined;
    const pullRequests = isInStop ? [] : await readPullRequests(id, seen, signal);
    const quota = isInStop ? [] : await askForQuota(seen, signal);
    if (pullRequests === undefined || quota === undefined) return undefined;
    const unread = seen
      .filter(({ work, change }) => change === null || isUnread(work))
      .map(({ work }) => ({ line: notRead(work.cycle) }));
    const effects = isInStop ? [] : await Promise.all(seen.flatMap(toLookAt));
    const saves = await Promise.all(seen.flatMap(toSave));

    // From here on nothing waits.
    const at = now();
    const steps = isInStop ? [] : stepsAgain(id, at);
    let check: Check | undefined;
    tickets.update(id, (ticket) => {
      const stopped = isInStop ? [] : stoppedIn(ticket);
      const items = [
        ...stopped,
        ...steps,
        ...pullRequests,
        ...unread,
        ...effects,
        ...saves,
        ...quota,
      ];
      check = { kind: "check", items, isInStop, isTold: false };
      const next = answered(ticket, given.id, check);
      return isInStop ? next : tryingAgain(next, at);
    });
    return check;
  }
  /** The step that waits for its time, or for a person, does not wait any more. */
  function stepsAgain(id: string, at: string): readonly Checked[] {
    return works.ofTicket(id).flatMap(({ unit }) => {
      const work = readWork(works, unit);
      const { failed, cycle } = work;
      if (failed === null || isGivenUp(work)) return [];
      // What it already failed still counts.
      works.update(unit, (current) => ({ ...current, failed: { ...failed, retryAt: at } }));
      return { line: stepAgain(failed.step, cycle) };
    });
  }

  /** What came of one that Engineering tries again. null: nobody knows yet. */
  function saidOf(id: string, item: AskedAgain, change: KnownChange): string | null {
    const { type, cycle } = item;
    if (type !== null) {
      const effect = change.effects.find((each) => each.effect === item.of);
      if (effect === undefined) return publicationDone(type, cycle);
      return effect.lastCheckedAt === item.triedAt ? null : publicationNotYet(type, cycle);
    }
    const episode = change.episodes.find((each) => each.episode === item.of);
    if (episode === undefined) {
      const lost = change.losses.slice(item.losses);
      return leftSaved(
        cycle,
        lost.map(({ cause }) => cause.text),
      );
    }
    if (episode.lastTriedAt === item.triedAt) return null;
    return leftNotYet(cycle, episode.cause.text, linesToDiscard(id, item));
  }
  function linesToDiscard(id: string, { unit, cycle }: AskedAgain): readonly string[] {
    const ticket = readTicket(tickets, id);
    if (readWork(works, unit).status === "ended")
      return [commandLine(ticket.page.reference, `w${cycle} discard`)];
    const lines = shownIn(ticket).flatMap(({ acts }) => acts);
    return lines.filter((line) => line.endsWith(" discard"));
  }

  async function askEngineering(item: AskedAgain, author: string, signal: AbortSignal) {
    const answer = await askAgain(item, author, signal);
    if (answer === undefined) return undefined;
    // Engineering is still to hear that the run is over, or was restored: nothing was done with that identity.
    const isToAsk = answer === "run-still-open" || answer === "stale-epoch";
    return isToAsk ? { ...item, id: await identity() } : { ...item, isAsked: true };
  }

  /** undefined: the Controller is stopping. */
  async function advance(
    id: string,
    item: Checked,
    author: string,
    signal: AbortSignal,
  ): Promise<Checked | undefined> {
    if ("line" in item) return item;
    if (item.kind === "effect") {
      const line = effectSaid(readTicket(tickets, id), item, now());
      return line === null ? item : { line };
    }
    if (!item.isAsked) return askEngineering(item, author, signal);
    const change = await readChange(item.unit, signal);
    const line = change?.kind === "known" ? saidOf(id, item, change) : null;
    return change && (line === null ? item : { line });
  }

  /** The Work that the ticket has open, while it goes on. */
  function goingIn(ticket: Ticket) {
    const unit = ticket.open?.unit;
    const work = unit === undefined ? undefined : works.find(unit);
    return unit && typeof work === "object" && work.status === "active" ? { unit, work } : null;
  }

  /** With what still holds the Work, and another command solves: only after the ticket says all that there is to say. */
  function tell(id: string, given: Given, { items, isInStop, isTold }: Check): Waited {
    const ticket = readTicket(tickets, id);
    const going = goingIn(ticket);
    const save = (answer: Answer) =>
      tickets.update(id, (current) => answered(current, given.id, answer));
    if (going && !isTold) {
      save({ kind: "check", items, isInStop, isTold: true });
      wake(going.unit);
      return { waitSeconds: 1 };
    }
    // Of one that Engineering cannot read, nobody evaluates anything.
    if (going?.work.unreadSince === null && !evaluate.isHeard(going.unit))
      return { waitSeconds: 1 };
    const holds = going && holdsIn(going.work, shownIn(ticket), ticket.page.reference);
    const lines = items!.map((item) => (item as { readonly line: string }).line);
    save(checked(lines, { isInStop, holds }));
    return undefined;
  }

  return {
    /** What names the next thing to do. */
    markOf: ({ items }: Check): string => JSON.stringify(items),

    async run(id: string, given: Given, before: Check, signal: AbortSignal): Promise<Waited> {
      const check = before.items ? before : await find(id, given, signal);
      if (check === undefined) return undefined;
      const items: Checked[] = [];
      for (const item of check.items!) {
        const next = await advance(id, item, given.by, signal);
        if (next === undefined) return undefined;
        items.push(next);
      }
      const left = items.flatMap((item) => ("line" in item ? [] : item.kind));
      if (left.length === 0) return tell(id, given, { ...check, items });
      tickets.update(id, (ticket) => answered(ticket, given.id, { ...check, items }));
      return { waitSeconds: left.every((kind) => kind === "effect") ? 1 : 10 };
    },
  };
}

/** Execution may be who cannot. */
const isUnread = ({ status, unreadSince }: Work): boolean =>
  status === "active" && unreadSince !== null;
/** Its pull request is nobody's any more, and the ticket is still delivered if somebody merges it. */
const isLeft = (work: Work): boolean =>
  work.status === "ended" && work.outcome!.kind === "canceled" && !isMerged(work);
