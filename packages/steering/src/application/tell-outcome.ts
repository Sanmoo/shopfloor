import type { ChangeSituation, KnownChange } from "@factory/engineering/api/change-situation";
import type { ReadinessSituation } from "@factory/engineering/api/readiness-situation";
import { labelOf } from "../domain/source.ts";
import { type Heard, outcomeHeard } from "../domain/ticket/outcome.ts";
import type { Work } from "../domain/work/work.ts";
import type { CycleRecords, TicketRepository, WorkRepository } from "./ports.ts";
import { readTicket } from "./ticket.ts";
import { readWork } from "./work-record.ts";

function keptOf(
  { versions, points, episodes, losses }: KnownChange,
  runs: Work["runs"],
): Pick<Heard, "code" | "isAtRisk"> {
  // Without an episode, Engineering is still to open one.
  const isAtRisk =
    episodes.length > 0 || runs.some(({ ending }) => ending?.retained?.episode === null);
  if (versions.length === 0 && points.length === 0) return { code: "none", isAtRisk };
  return { code: isAtRisk || losses.length > 0 ? "part" : "whole", isAtRisk };
}

/** Tells a ticket how one of its Works ended, with the facts that the team reads in it. */
export function createTellOutcome(deps: {
  readonly tickets: TicketRepository;
  readonly records: CycleRecords;
  readonly works: WorkRepository;
  readonly engineering: {
    readonly changeSituation: ChangeSituation;
    readonly readinessSituation: ReadinessSituation;
  };
  readonly now: () => string;
}) {
  const { tickets, records, works } = deps;
  const { changeSituation, readinessSituation } = deps.engineering;

  /** What Engineering has of it. A Work that it does not know left nothing there. */
  async function find(unit: string) {
    const { registration, branch, base, runs } = readWork(works, unit);
    if (registration !== "done")
      return { isMerged: false, pullRequest: null, code: "none", isAtRisk: false } as const;
    const change = await changeSituation.read({ unit });
    const readiness = await readinessSituation.read({ unit });
    if (change.kind !== "known" || readiness.kind !== "known")
      throw new Error(`Engineering cannot read its record of the unit ${unit}`);
    const { state, integration } = readiness;
    const into = integration.kind === "integrated-elsewhere" ? integration.branch : null;
    return {
      // Engineering has the fact, and is about to tell it.
      isMerged: integration.kind === "integrated",
      pullRequest: change.pullRequest && {
        ...change.pullRequest,
        branch: branch!,
        isOpen: state === "open",
        merge: state === "integrated" ? { into, target: base } : null,
      },
      ...keptOf(change, runs),
    };
  }

  return {
    /** Only reads. */
    find,
    /** false: it is a delivery that the Work is about to hear, and nobody reads meanwhile that it was canceled. */
    record(unit: string, { isMerged, ...facts }: Awaited<ReturnType<typeof find>>): boolean {
      const { ticket: id, cycle, outcome } = readWork(works, unit);
      const { kind, cause } = outcome!;
      if (isMerged && kind === "canceled") return false;
      const nextLabel = labelOf(records.sources(), readTicket(tickets, id).source);
      const heard = { unit, cycle, kind, cause, ...facts, nextLabel };
      tickets.update(id, (ticket, draw) => outcomeHeard(ticket, heard, { draw, now: deps.now() }));
      return true;
    },
  };
}
