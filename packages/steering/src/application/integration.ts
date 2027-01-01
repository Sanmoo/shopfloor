import type { OperatingCondition } from "@factory/administration/api/operating-condition";
import type { ChangeSituation } from "@factory/engineering/api/change-situation";
import type { PullRequestIntegration } from "@factory/engineering/api/pull-request-integration";
import { isDue } from "../domain/trouble.ts";
import { isDelivered, isStill, type Look, looked, mergeSeen } from "../domain/work/outcome.ts";
import { isMerged, type Merge } from "../domain/work/work.ts";
import type { Ask } from "./ask.ts";
import type { createControl } from "./control.ts";
import type { TicketRepository, WorkRepository } from "./ports.ts";
import { readTicket } from "./ticket.ts";
import { changeWork, readWork } from "./work-record.ts";

export type Integration = Awaited<
  ReturnType<PullRequestIntegration["read"]>
>["units"][number]["integration"]["kind"];

/** Where the pull requests of a ticket went: before a Work of it ends, and before another one enters. */
export function createIntegration(deps: {
  readonly tickets: TicketRepository;
  readonly works: WorkRepository;
  readonly control: Pick<ReturnType<typeof createControl>, "decide" | "follow">;
  readonly operatingCondition: OperatingCondition;
  readonly engineering: {
    readonly changeSituation: ChangeSituation;
    readonly pullRequestIntegration: PullRequestIntegration;
  };
  readonly ask: Ask;
  readonly now: () => string;
}) {
  const { tickets, works, control, ask, now } = deps;
  const { changeSituation, pullRequestIntegration } = deps.engineering;

  /** With the number of the ones that were merged, for who hears it here before Engineering tells. */
  async function find(units: readonly string[]) {
    const { units: all } = await pullRequestIntegration.read({ units });
    const found: { unit: string; integration: Integration; merge: Merge | null }[] = [];
    for (const { unit, integration } of all) {
      const { kind } = integration;
      const isThere = kind === "integrated" || kind === "integrated-elsewhere";
      const change = isThere ? await changeSituation.read({ unit }) : null;
      if (change === null) found.push({ unit, integration: kind, merge: null });
      else if (change.kind !== "known" || change.pullRequest === null)
        found.push({ unit, integration: "inconclusive", merge: null });
      else {
        const branch = kind === "integrated-elsewhere" ? integration.branch : null;
        const merge = { pullRequest: change.pullRequest.number, branch };
        found.push({ unit, integration: kind, merge });
      }
    }
    return found;
  }

  /**
   * What GitHub says now of every Work of the ticket that Engineering has, in one call, without the ones that are known to have been merged: what
   * became of those does not change. What was merged is recorded in its Work, also in one that ended. undefined: the Controller is stopping.
   * shortcut: Engineering takes 100 units in a call, and nobody cancels a ticket so many times. More calls, if somebody does.
   */
  async function read(
    id: string,
    signal: AbortSignal,
  ): Promise<ReadonlyMap<string, Integration> | undefined> {
    const units = works.ofTicket(id).flatMap(({ unit, work }) => {
      if (work === "damaged") throw new Error(`the Work ${unit} cannot be read`);
      return work.registration === "done" && !isMerged(work) ? unit : [];
    });
    if (units.length === 0) return new Map();
    const found = await ask(signal, `the pull requests of the ticket ${id}`, () => find(units));
    if (found === undefined) return undefined;
    for (const { unit, merge } of found)
      if (merge) changeWork(works, unit, (work) => mergeSeen(work, merge, now()));
    return new Map(found.map(({ unit, integration }) => [unit, integration]));
  }

  const waitingIn = (id: string): string | undefined =>
    works.awaitingReading().find(({ ticket }) => ticket === id)?.unit;

  /** Another Work of it was delivered, and the ticket is still to hear it. Until then, a reading would end this one by the wrong cause. */
  const isBehind = (id: string): boolean =>
    works.ofTicket(id).some(({ work }) => work !== "damaged" && isDelivered(work)) &&
    readTicket(tickets, id).delivered === null;

  /** One of which something is still to be known holds the others too: the merge that closed the ticket may be of any of them. */
  function refusalIn(found: ReadonlyMap<string, Integration> = new Map()): Look["refusal"] {
    const all = new Set(found.values());
    const kind = (["inconclusive", "undetermined"] as const).find((each) => all.has(each));
    return kind === undefined ? null : { kind };
  }

  return {
    read,
    /** What names the next reading for the end of a Work. null: nobody has to read anything now. `next`: when it is, or null if it is time. */
    pending(id: string): { readonly mark: string; readonly next: string | null } | null {
      const { closing, failed } = readWork(works, waitingIn(id)!);
      if (isBehind(id)) return null;
      const last = failed?.step === "integration" ? failed : null;
      const isItsTime = last === null || isDue({ retryAt: last.retryAt! }, now(), last.since);
      return {
        mark: JSON.stringify([closing?.code, last?.failures]),
        next: isItsTime ? null : last.retryAt,
      };
    },

    /** Also decides what follows. What breaks counts as a reading that says nothing: a Work that somebody canceled does not wait for it forever. */
    async run(
      id: string,
      signal: AbortSignal,
    ): Promise<{ readonly waitSeconds: number } | undefined> {
      const { kind } = await deps.operatingCondition.check({ act: "observe" });
      if (kind === "withheld") return { waitSeconds: 60 };
      const unit = waitingIn(id);
      // Engineering told it in the meantime.
      if (unit === undefined) return undefined;
      const isLast = isStill(readWork(works, unit));
      let refusal: Look["refusal"];
      try {
        refusal = refusalIn(await read(id, signal));
      } catch (error) {
        refusal = { reason: String(error) };
      }
      // What a stop cut is not a failure.
      if (signal.aborted || isBehind(id)) return undefined;
      works.update(unit, (work) => {
        const followed = control.follow(unit, work, now());
        return control.decide(unit, looked(followed, { isLast, refusal }, now()));
      });
      return undefined;
    },
  };
}
