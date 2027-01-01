import type { ChangeSituation, KnownChange } from "@factory/engineering/api/change-situation";
import type { PreservationRisk } from "@factory/engineering/api/preservation-risk";
import type { ReadinessSituation } from "@factory/engineering/api/readiness-situation";
import { labelOf } from "../domain/source.ts";
import { type Heard, outcomeHeard } from "../domain/ticket/outcome.ts";
import type { Findings } from "../domain/work/evaluation.ts";
import { dueTo, type Work } from "../domain/work/work.ts";
import type { Ask } from "./ask.ts";
import type { CycleRecords, TicketRepository, WorkRepository } from "./ports.ts";
import { risksOf } from "./risks.ts";
import { readTicket } from "./ticket.ts";
import { readWork } from "./work-record.ts";

/** What a run could not save, and Engineering may still have to open an episode for. */
const withoutEpisode = ({ runs }: Work) =>
  runs.map(({ ending }) => ending?.retained).find((each) => each?.episode === null);

/** What of the Work is still only in a sandbox. null: nothing. */
function riskIn(risks: Findings["risks"], work: Work): Heard["risk"] {
  const [first] = risks;
  if (first) {
    const atRisk = risks.flatMap((risk) => risk.atRisk);
    return { cause: first.cause, atRisk, dataMissing: risks.some((risk) => risk.dataMissing) };
  }
  const retained = withoutEpisode(work);
  return retained ? { cause: retained.cause, atRisk: [], dataMissing: true } : null;
}

function codeIn({ versions, points, losses }: KnownChange, risk: Heard["risk"]): Heard["code"] {
  if (versions.length === 0 && points.length === 0) return "none";
  return risk || losses.length > 0 ? "part" : "whole";
}

/** Tells a ticket how one of its Works ended, with the facts that the team reads in it. */
export function createTellOutcome(deps: {
  readonly tickets: TicketRepository;
  readonly records: CycleRecords;
  readonly works: WorkRepository;
  readonly engineering: {
    readonly changeSituation: ChangeSituation;
    readonly readinessSituation: ReadinessSituation;
    readonly preservationRisk: PreservationRisk;
  };
  readonly ask: Ask;
  readonly now: () => string;
}) {
  const { tickets, records, works } = deps;
  const { changeSituation, readinessSituation } = deps.engineering;

  /** What Engineering has of it. A Work that it does not know left nothing there. */
  async function find(unit: string) {
    const work = readWork(works, unit);
    const { registration, branch, base } = work;
    if (registration !== "done")
      return {
        isMerged: false,
        pullRequest: null,
        code: "none",
        risk: null,
      } as const;
    const change = await changeSituation.read({ unit });
    const readiness = await readinessSituation.read({ unit });
    if (change.kind !== "known" || readiness.kind !== "known")
      throw new Error(`Engineering cannot read its record of the unit ${unit}`);
    const { state, integration } = readiness;
    const risk = riskIn(await risksOf(deps.engineering, unit, change), work);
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
      code: codeIn(change, risk),
      risk,
    };
  }

  return {
    /** Only reads. */
    find,
    isAtRisk: async (unit: string, signal: AbortSignal): Promise<boolean> => {
      const change = await deps.ask(signal, `what is at risk of the unit ${unit}`, () =>
        changeSituation.read({ unit }),
      );
      if (change?.kind !== "known" || change.episodes.length > 0) return true;
      const work = readWork(works, unit);
      // Once it heard of the end, Engineering has an episode for all that is still there.
      return withoutEpisode(work) !== undefined && dueTo(work, "engineering") !== undefined;
    },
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
