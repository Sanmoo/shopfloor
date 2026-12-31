import type { Position, Spent, Stop, StopCause, Value } from "../api/types.ts";
import type { StartRequest } from "../api/work-runs.ts";
import { advance } from "./advance.ts";
import type {
  Delay,
  EnvironmentEvent,
  ImagePreparation,
  PlacedInputs,
  PreparedCode,
  Provided,
} from "./environment.ts";
import type { Invocation, KeptSession } from "./invocation.ts";
import type { LevelOrder, ReserveOrder } from "./orders.ts";
import type { AcceptedResult, Activity, Decision, Process } from "./process.ts";

export type Occurrence = {
  readonly position: Position;
  /** The name of the activity. */
  readonly step: string;
  /** The last one that began. 0: none did. */
  readonly attempt: number;
  /** false: the next beginning is of another attempt. */
  readonly isAttemptOpen: boolean;
  /** Why it is due and does not go on. */
  readonly delay: Delay | null;
  /** The number of the last request for its Declaration. It grows with each sandbox to ask for. */
  readonly declarations: number;
  /** The last one that was refused: the next request asks for another in its place. */
  readonly refusedImage: ImagePreparation | null;
  /** Of the last attempt and sandbox that had it. */
  readonly code: PreparedCode | null;
  /** In the last sandbox that got them. */
  readonly inputs: PlacedInputs | null;
  /** The ones that hold now. null: the activity has none, because no agent does it. */
  readonly limits: {
    readonly attempts: number;
    readonly minutes: number | null;
    readonly costMicroUsd: number | null;
  };
  readonly spent: Spent;
  /**
   * The profile in use, by its index in the queue of models with that identity, and the ones of it that failed. null: the next beginning reads the
   * queue, and takes the first one.
   */
  readonly queue: {
    readonly id: string;
    readonly index: number;
    readonly tried: StopCause["profiles"];
  } | null;
  /** The conversation that the next invocation continues. */
  readonly session: KeptSession | null;
  /** The last one. `number` grows with each one. Without `output`, the agent stopped without a result. */
  readonly delivery: { readonly number: number; readonly output?: Value } | null;
  readonly result: AcceptedResult | null;
};

/** The sandbox in use, or that was asked for. The three facts are independent: a later one does not erase another. */
export type Sandbox = {
  /** Made here, and recorded before it is asked for. */
  readonly request: string;
  /** Recorded before the sandbox is asked for: the same request always goes with the same one. null: it was not asked for yet. */
  readonly image: ImagePreparation | null;
  /** null: it is not ready yet. */
  readonly resource: string | null;
  /** Its end is proved. */
  readonly isLost: boolean;
  /** It answered, and refused the work; or the inspection refused what is in it. */
  readonly hasRefused: boolean;
  /** Nothing proves that it runs, nor that it stopped. */
  readonly isSilent: boolean;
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
  /** The one in use. */
  readonly allocation: string | null;
  /** The identity of the environment that it asked for, and did not get yet. */
  readonly need: string | null;
  /** What each need got, also after the allocation was released. */
  readonly provided: readonly Provided[];
  /** What the requester has to know about its environment, in order. */
  readonly environmentEvents: readonly EnvironmentEvent[];
  readonly sandbox: Sandbox | null;
  /** In the order in which they began. */
  readonly invocations: readonly Invocation[];
  /** null: it is not final. */
  readonly outcome: "concluded" | "ended" | null;
};

const nothingSpent: Spent = { seconds: 0, costMicroUsd: 0, unknownMessages: 0 };

const newOccurrence = (position: Position, step: Activity): Occurrence => ({
  position,
  step: step.kind === "agent" ? step.name : "publish",
  attempt: 0,
  isAttemptOpen: false,
  delay: null,
  declarations: 0,
  refusedImage: null,
  code: null,
  inputs: null,
  limits: { minutes: null, costMicroUsd: null, ...step.limits },
  spent: nothingSpent,
  queue: null,
  session: null,
  delivery: null,
  result: null,
});

/** Throws for a process that has nothing to do and does not end. The Definition refuses one. */
export function firstProgress(process: Process): Progress {
  const { due, decisions, end } = advance(process, "implement", {
    results: new Map(),
    decisions: new Map(),
  });
  if (due.length === 0 && !end) throw new Error("the process stops before its first activity");
  return {
    occurrences: due.map(({ position, step }) => newOccurrence(position, step)),
    decisions,
    end: end && { position: end.position },
    stops: [],
  };
}

/** The kept copy of the bound version is damaged. */
export const unreadableDefinition: StopCause = {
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
};

export const unreadableProcess = (stop: string, openedAt: string): Stop => ({
  stop,
  openedAt,
  position: null,
  step: null,
  causes: [unreadableDefinition],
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
    allocation: request.allocation,
    need: null,
    provided: [],
    environmentEvents: [],
    sandbox: null,
    invocations: [],
    ...progress,
    outcome: null,
  };
}
