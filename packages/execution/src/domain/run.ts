import type { Position, Stop } from "../api/types.ts";
import type { StartRequest } from "../api/work-runs.ts";
import { advance } from "./advance.ts";
import type { LevelOrder, ReserveOrder } from "./orders.ts";
import type { AcceptedResult, Decision, Process } from "./process.ts";

export type Occurrence = {
  readonly position: Position;
  /** The last one that began. 0: none did. */
  readonly attempt: number;
  readonly result: AcceptedResult | null;
};

/** Where a run is in its process. */
type Progress = {
  /** In the order in which they became due. */
  readonly occurrences: readonly Occurrence[];
  readonly decisions: readonly Decision[];
  /** The end that was reached. */
  readonly end: { readonly position: Position } | null;
  /** The open ones. */
  readonly stops: readonly Stop[];
};

export type Run = Progress & {
  /** It never changes. */
  readonly request: StartRequest;
  readonly level: LevelOrder;
  /** The one that holds now. */
  readonly reserve: ReserveOrder;
  /** null: it is not final. */
  readonly outcome: "concluded" | "ended" | null;
};

/** Throws for a process that has nothing to do and does not end. The Definition refuses one. */
export function firstProgress(process: Process): Progress {
  const { due, decisions, end } = advance(process, "implement", {
    results: new Map(),
    decisions: new Map(),
  });
  if (due.length === 0 && !end) throw new Error("the process stops before its first activity");
  return {
    occurrences: due.map(({ position }) => ({ position, attempt: 0, result: null })),
    decisions,
    end: end && { position: end.position },
    stops: [],
  };
}

export const unreadableProcess = (stop: string, openedAt: string): Stop => ({
  stop,
  openedAt,
  position: null,
  step: null,
  causes: [
    {
      code: "process-unreadable",
      fact: {
        code: "definition-unreadable",
        text: "a cópia guardada da Definição deste Trabalho está estragada",
      },
      acts: ["checkAgain"],
      attempts: null,
      spent: null,
      limits: null,
      profiles: [],
      details: null,
    },
  ],
});

/** `level` and `reserve`: what was set before the start. */
export function newRun(
  request: StartRequest,
  { level, reserve }: { readonly level: LevelOrder; readonly reserve: ReserveOrder | undefined },
  progress: Progress,
): Run {
  return {
    request,
    level,
    reserve: reserve ?? { version: 1, ...request.reserve },
    ...progress,
    outcome: null,
  };
}
