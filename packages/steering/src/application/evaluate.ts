import type { OperatingCondition } from "@factory/administration/api/operating-condition";
import type { ChangeSituation, KnownChange } from "@factory/engineering/api/change-situation";
import type { PreservationRisk } from "@factory/engineering/api/preservation-risk";
import type { ReadinessSituation } from "@factory/engineering/api/readiness-situation";
import type { RunSituation } from "@factory/execution/api/run-situation";
import { commitShown } from "../domain/texts/parts.ts";
import { isToldOf, told as toldIn } from "../domain/ticket/notices.ts";
import { evaluated, type Findings, unread } from "../domain/work/evaluation.ts";
import { noticesOf } from "../domain/work/notices.ts";
import { knownRun, type Work } from "../domain/work/work.ts";
import type { Ask } from "./ask.ts";
import type { createControl } from "./control.ts";
import type { CycleRecords, TicketRepository, WorkRepository } from "./ports.ts";
import { readTicket } from "./ticket.ts";
import { readWork } from "./work-record.ts";

/** Decides what a Work needs, and what the team has to know of it, with what Engineering and Execution say now. */
export function createEvaluate(deps: {
  readonly tickets: TicketRepository;
  readonly works: WorkRepository;
  readonly records: CycleRecords;
  readonly control: Pick<ReturnType<typeof createControl>, "heard">;
  readonly operatingCondition: OperatingCondition;
  readonly engineering: {
    readonly changeSituation: ChangeSituation;
    readonly readinessSituation: ReadinessSituation;
    readonly preservationRisk: PreservationRisk;
  };
  readonly execution: { readonly runSituation: RunSituation };
  readonly ask: Ask;
  readonly now: () => string;
}) {
  const { tickets, works, control } = deps;
  const { changeSituation, readinessSituation, preservationRisk } = deps.engineering;
  /** By the unit, since this start: how many times somebody told something of it, and the mark of the last evaluation. */
  const told = new Map<string, number>();
  const done = new Map<string, string>();
  /** By the unit: the last news that the ticket already says what came of. */
  const heard = new Map<string, string>();

  /** Another one each time that somebody tells something, and that a run begins or is over: the answer to an order may be the first to say so. */
  function newsOf(unit: string, { runs }: Work): string {
    const last = runs.at(-1);
    return JSON.stringify([told.get(unit) ?? 0, last?.run, last?.over === null]);
  }
  /** Another one too each time that a cycle ends. */
  const markOf = (unit: string, work: Work): string =>
    `${deps.records.cycle().endedAt} ${newsOf(unit, work)}`;

  async function findRisks(unit: string, { episodes }: KnownChange): Promise<Findings["risks"]> {
    const risks: Findings["risks"][number][] = [];
    for (const { episode } of episodes) {
      const risk = await preservationRisk.read({ unit, episode });
      if (risk.kind !== "open") continue;
      const { cause, safePoint, dataMissing } = risk;
      const atRisk = risk.atRisk.map((commit) => ({ text: commitShown(commit) }));
      risks.push({ episode, cause, safePoint, atRisk, dataMissing });
    }
    return risks;
  }

  /** A merge that closed the ticket may be of any Work of it: until somebody knows, this one waits. */
  async function findUndetermined(
    unit: string,
    { closing, integration, ticket }: Work,
  ): Promise<Findings["undetermined"]> {
    if (closing === null && integration === null) return null;
    const all = closing === null ? [] : works.ofTicket(ticket);
    const others = all.flatMap(({ unit: other, work }) =>
      other === unit || work === "damaged" || work.registration !== "done" ? [] : other,
    );
    for (const each of [unit, ...others]) {
      const change = await changeSituation.read({ unit: each });
      if (change.kind !== "known" || change.pullRequest === null) continue;
      const effect = change.effects.find(({ type }) => type === "integration");
      if (effect) return { pullRequest: change.pullRequest.number, since: effect.since };
    }
    return null;
  }

  /** null: somebody has a damaged record. */
  async function find(unit: string, work: Work): Promise<Findings | null> {
    const change = await changeSituation.read({ unit });
    const readiness = await readinessSituation.read({ unit });
    const last = work.runs.at(-1);
    // Also of one that is over: it may have published, and nobody looked until now.
    const run =
      last === undefined || (last.over !== null && work.isAttended)
        ? null
        : await deps.execution.runSituation.read({ run: last.run });
    if ([change, readiness, run].some((answer) => answer?.kind === "unreadable")) return null;
    return {
      change: change.kind === "known" ? change : null,
      integration: readiness.kind === "known" ? readiness.integration.kind : null,
      run: run?.kind === "known" ? run : null,
      risks: change.kind === "known" ? await findRisks(unit, change) : [],
      undetermined: await findUndetermined(unit, work),
    };
  }

  /** undefined: nobody needs it any more. */
  async function ask(unit: string, work: Work, signal: AbortSignal) {
    try {
      return await deps.ask(signal, `the situation of the Work ${unit}`, () => find(unit, work));
    } catch (error) {
      // It ended in the meantime: its failure would stay with nobody to end it.
      if (readWork(works, unit).status === "ended") return undefined;
      throw error;
    }
  }

  /** Nothing else writes the notices of an active Work: whatever happened before, from here on they are all that there is to say. */
  function tellTicket(unit: string, work: Work, findings: Findings, now: string): void {
    const ticket = readTicket(tickets, work.ticket);
    const before = ticket.notices.open.map(({ about }) => about);
    const all = noticesOf(work, findings, before, now);
    const isOver = (run: string) => knownRun(work, run).over !== null;
    if (!isToldOf(ticket, all))
      tickets.update(work.ticket, (current, draw) => toldIn(current, all, { isOver, draw, now }));
    heard.set(unit, newsOf(unit, work));
  }

  return {
    /** Somebody told something of it. */
    tell: (unit: string): void => void told.set(unit, (told.get(unit) ?? 0) + 1),

    /** What the ticket says of an active Work is what is known: a notice that leaves now is true. */
    isHeard: (unit: string): boolean => {
      const work = readWork(works, unit);
      const isLast = heard.get(unit) === newsOf(unit, work);
      return isLast && control.heard(unit, work, deps.now()).followed.status === "active";
    },

    /** What names the evaluation that is still to be done, or null. */
    pending(unit: string, work: Work): string | null {
      const mark = markOf(unit, work);
      return done.get(unit) === mark ? null : mark;
    },

    async run(
      unit: string,
      signal: AbortSignal,
    ): Promise<{ readonly waitSeconds: number } | undefined> {
      const before = readWork(works, unit);
      const mark = markOf(unit, before);
      const { kind } = await deps.operatingCondition.check({ act: "observe" });
      const findings = await ask(unit, before, signal);
      if (findings === undefined) return undefined;

      // From here on nothing waits: what is decided is recorded before anything else happens.
      const work = readWork(works, unit);
      // What was read before it happened would be taken for what came of it. It is due again, with another mark.
      if (markOf(unit, work) !== mark) return undefined;
      const now = deps.now();
      const decide = (current: Work): Work => {
        const { followed, notices } = control.heard(unit, current, now);
        return findings === null
          ? unread(followed, now)
          : evaluated(followed, findings, { notices, now });
      };
      const isStopping = kind === "withheld";
      const next = isStopping ? control.heard(unit, work, now).followed : decide(work);
      // While the Installation stops nothing begins, and the team still has to know what keeps it from stopping.
      if (findings !== null && next.status === "active") tellTicket(unit, next, findings, now);
      if (isStopping) return { waitSeconds: 60 };
      if (JSON.stringify(decide(work)) !== JSON.stringify(work)) works.update(unit, decide);
      if (findings === null) return { waitSeconds: 60 };
      done.set(unit, mark);
      return undefined;
    },
  };
}
