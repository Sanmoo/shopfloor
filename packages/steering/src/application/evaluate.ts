import type { OperatingCondition } from "@factory/administration/api/operating-condition";
import type { ChangeSituation } from "@factory/engineering/api/change-situation";
import type { ReadinessSituation } from "@factory/engineering/api/readiness-situation";
import type { RunSituation } from "@factory/execution/api/run-situation";
import { evaluated, type Findings, unread } from "../domain/work/evaluation.ts";
import type { Work } from "../domain/work/work.ts";
import type { Ask } from "./ask.ts";
import type { createControl } from "./control.ts";
import type { CycleRecords, WorkRepository } from "./ports.ts";
import { openNotices } from "./standing.ts";
import { readWork } from "./work-record.ts";

/** Decides what a Work needs, with what Engineering and Execution say now. */
export function createEvaluate(deps: {
  readonly works: WorkRepository;
  readonly records: CycleRecords;
  readonly control: Pick<ReturnType<typeof createControl>, "follow">;
  readonly operatingCondition: OperatingCondition;
  readonly engineering: {
    readonly changeSituation: ChangeSituation;
    readonly readinessSituation: ReadinessSituation;
  };
  readonly execution: { readonly runSituation: RunSituation };
  readonly ask: Ask;
  readonly now: () => string;
}) {
  const { works, control } = deps;
  const { changeSituation, readinessSituation } = deps.engineering;
  /** By the unit, since this start: how many times somebody told something of it, and the mark of the last evaluation. */
  const told = new Map<string, number>();
  const done = new Map<string, string>();

  /** Another one each time that a cycle ends, that somebody tells something, and that a run begins or is over. */
  function markOf(unit: string, { runs }: Work): string {
    const last = runs.at(-1);
    const { endedAt } = deps.records.cycle();
    return JSON.stringify([endedAt, told.get(unit) ?? 0, last?.run, last?.over === null]);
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
    };
  }

  return {
    /** Somebody told something of it. */
    tell: (unit: string): void => void told.set(unit, (told.get(unit) ?? 0) + 1),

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
      if (kind === "withheld") return { waitSeconds: 60 };
      let findings: Findings | null | undefined;
      try {
        findings = await deps.ask(signal, `the situation of the Work ${unit}`, () =>
          find(unit, before),
        );
      } catch (error) {
        // It ended in the meantime: its failure would stay with nobody to end it.
        if (readWork(works, unit).status === "ended") return undefined;
        throw error;
      }
      if (findings === undefined) return undefined;

      // From here on nothing waits: what is decided is recorded before anything else happens.
      const work = readWork(works, unit);
      // What was read before it happened would be taken for what came of it. It is due again, with another mark.
      if (markOf(unit, work) !== mark) return undefined;
      const now = deps.now();
      const decide = (current: Work): Work => {
        const followed = control.follow(unit, current, now);
        return findings === null
          ? unread(followed, now)
          : evaluated(followed, findings, { notices: openNotices, now });
      };
      if (JSON.stringify(decide(work)) !== JSON.stringify(work)) works.update(unit, decide);
      if (findings === null) return { waitSeconds: 60 };
      done.set(unit, mark);
      return undefined;
    },
  };
}
