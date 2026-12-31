import type { ChangeFacts } from "../api/change-around-activity.ts";
import type { PublishAnswer } from "../api/publish-activity.ts";
import type {
  Fact,
  Position,
  Risk,
  RunEnd,
  ShownItem,
  Spent,
  Stop,
  StopCause,
  Value,
} from "../api/types.ts";
import type { StartRequest } from "../api/work-runs.ts";
import { advance, type Advance } from "./advance.ts";
import type {
  Delay,
  ImagePreparation,
  PlacedInputs,
  PreparedCode,
  Provided,
} from "./environment.ts";
import type { Owing } from "./events.ts";
import type { Invocation, KeptSession } from "./invocation.ts";
import type { LevelOrder, ReserveOrder } from "./orders.ts";
import type {
  Activity,
  AgentStep,
  Decision,
  EndStep,
  Process,
  Reference,
  Shown,
} from "./process.ts";
import type { ModelOfAccount } from "./quota.ts";

/** The current version of the change after an activity, and what the inspection found. */
export type Inspected = {
  readonly version: string | null;
  readonly change: ChangeFacts | null;
};
/** What became of a delivery. `returned`: the agent has not answered it yet with another one. `discarded`: nothing of it counts. */
export type Judgement =
  | { readonly kind: "returned"; readonly text: string }
  | ({ readonly kind: "approved" } & Inspected)
  | { readonly kind: "not-preserved" }
  | { readonly kind: "discarded" };
/** `number` grows with each one of the activity. Without `output`, the agent stopped without a result. `judgement` null: nobody judged it. */
export type Delivery = {
  readonly number: number;
  readonly output?: Value;
  readonly judgement: Judgement | null;
};
/** It never changes. */
export type Result = Inspected & {
  readonly output: Readonly<Record<string, Value>>;
  readonly acceptedAt: string;
};

/** What is asked of who publishes, and where it is. What it asks is the same in every attempt. */
export type Publication = {
  /** The last one that was accepted. null: there is none. */
  readonly version: string | null;
  readonly title: string | null;
  readonly body: string | null;
  readonly show: readonly ShownItem[];
  /** The number of the last request. It grows with each one of the activity, also in another attempt. 0: there was none. */
  readonly request: number;
  /** The newest one, whatever request it came after. */
  readonly answer: PublishAnswer | null;
  /**
   * `due`: a request has to begin. `asked`: it is recorded, and nobody knows whether it arrived. `answered`: the answer did not change the
   * occurrence yet. `applied`: it did.
   */
  readonly phase: "due" | "asked" | "answered" | "applied";
};

/** What has to come from outside. It is not a stop: the activity goes on alone when it comes. */
export type Waiting = { readonly since: string } & (
  | {
      readonly kind: "quota";
      /** Whose queue of models it is, and its identity. */
      readonly agent: string;
      readonly queue: string;
      /** The ones without quota. Until when is always read from what the Installation knows of each one. */
      readonly models: readonly ModelOfAccount[];
    }
  /** Nobody knows whether what was sent arrived. */
  | { readonly kind: "publication" }
);
export type QuotaWait = Extract<Waiting, { readonly kind: "quota" }>;

export type Occurrence = {
  readonly position: Position;
  /** The name of the activity. */
  readonly step: string;
  /** The last one that began. 0: none did. */
  readonly attempt: number;
  /** false: the next beginning is of another attempt. */
  readonly isAttemptOpen: boolean;
  /** Since when it is as it is: due, in progress, waiting, stopped or done. */
  readonly since: string;
  /** Why it is due and does not go on. */
  readonly delay: Delay | null;
  /** null: nothing. While it waits, it is not due. */
  readonly waiting: Waiting | null;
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
   * The profile in use, by its index in the queue of models with that identity, and the ones before it: the ones that failed, and the ones that were
   * skipped because they had no quota. null: the next beginning reads the queue, and takes the first one.
   */
  readonly queue: {
    readonly id: string;
    readonly index: number;
    readonly tried: StopCause["profiles"];
    readonly withoutQuota: readonly ModelOfAccount[];
  } | null;
  /** The conversation that the next invocation continues. */
  readonly session: KeptSession | null;
  /** The last one. null: there is none, or its result was accepted. */
  readonly delivery: Delivery | null;
  /** How many outputs of the attempt came back for not being what the process asks. */
  readonly resends: number;
  /** The number of the last time that Engineering was asked to save its work. It grows with each one, also in another attempt. */
  readonly preservations: number;
  /** null: an agent does the activity. */
  readonly publication: Publication | null;
  readonly result: Result | null;
};

/** What was asked last about the work that is only in the sandbox. */
export type Preservation = {
  /** The sandbox is being left: nothing begins in it any more, whatever orders come. */
  readonly isFinal: boolean;
  /** null: nobody knows it yet. `safe`: nothing there is still to be saved. Otherwise, what may be lost. */
  readonly answer: "safe" | Risk | null;
};

/** The sandbox in use, or that was asked for. The facts are independent: a later one does not erase another. */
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
  /** The team gave up what may be only in it. */
  readonly isDiscarded: boolean;
  /** The last attempt that asked for it, or for the code in it: its work is saved in this name. */
  readonly user: {
    readonly position: Position;
    readonly attempt: number;
    readonly mayModify: boolean;
  };
  /** How many turns began in it until the last delivery that Engineering accepted. */
  readonly inspectedTurns: number;
  /** The same, until the last time that Engineering saved what was there. */
  readonly savedTurns: number;
  /** null: nothing, or it was saved, and the sandbox goes on. */
  readonly preservation: Preservation | null;
};

/** Where a run is in its process. */
export type Progress = {
  /** In the order in which they became due. */
  readonly occurrences: readonly Occurrence[];
  readonly decisions: readonly Decision[];
  /** The end that was reached. */
  readonly end: ({ readonly position: Position } & RunEnd) | null;
  /** The open ones. */
  readonly stops: readonly Stop[];
};

export type Run = Progress & {
  /** The identities of the stops that are over. None of them opens again. */
  readonly resolvedStops: readonly string[];
  /** The stops whose work at risk the Factory already asked about again on its own. Each one only once. */
  readonly askedAlone: readonly string[];
  /** It never changes. */
  readonly request: StartRequest;
  readonly startedAt: string;
  readonly level: LevelOrder;
  /** The one that holds now. */
  readonly reserve: ReserveOrder;
  /** The one in use. */
  readonly allocation: string | null;
  /** The identity of the environment that it asked for, and did not get yet. */
  readonly need: string | null;
  /** What each need got, also after the allocation was released. */
  readonly provided: readonly Provided[];
  readonly lastEvent: Owing["lastEvent"];
  readonly owed: Owing["owed"];
  readonly sandbox: Sandbox | null;
  /** What was in use when the run had to end with work that nobody saved: it stays as it is. */
  readonly retained: {
    readonly allocation: string;
    readonly episode: string | null;
    readonly cause: Fact;
  } | null;
  /** In the order in which they began. */
  readonly invocations: readonly Invocation[];
  /** null: it is not final. */
  readonly outcome: "concluded" | "ended" | null;
  /** When it got the outcome. */
  readonly finishedAt: string | null;
};

const nothingSpent: Spent = { seconds: 0, costMicroUsd: 0, unknownMessages: 0 };

/** undefined: the agent left it out, or it is not of a result. */
function fieldAt(value: Reference, occurrences: readonly Occurrence[]): Value | undefined {
  if (value.from === "change") return undefined;
  const activity = occurrences.find(({ step, result }) => step === value.step && result !== null);
  return activity?.result?.output[value.field];
}

/** A field that the agent left out is not shown. */
function shownItem({ title, value }: Shown, occurrences: readonly Occurrence[]): ShownItem[] {
  const field = fieldAt(value, occurrences);
  if (field === undefined) return [];
  return typeof field === "string"
    ? [{ kind: "text", title: title!, text: field }]
    : [{ kind: "alerts", alerts: field as readonly string[] }];
}

/** What it asks never changes: the results that it reads are already accepted. */
function newPublication(step: Activity, occurrences: readonly Occurrence[]): Publication | null {
  if (step.kind === "agent") return null;
  const textAt = (value: Reference) => (fieldAt(value, occurrences) ?? null) as string | null;
  return {
    version: occurrences.findLast(({ result }) => result !== null)?.result?.version ?? null,
    title: textAt(step.title),
    body: textAt(step.body),
    show: step.show.flatMap((each) => shownItem(each, occurrences)),
    request: 0,
    answer: null,
    phase: "due",
  };
}

const newOccurrence = (
  { position, step }: Advance["due"][number],
  occurrences: readonly Occurrence[],
  since: string,
): Occurrence => ({
  position,
  step: step.kind === "agent" ? step.name : "publish",
  attempt: 0,
  isAttemptOpen: false,
  since,
  delay: null,
  waiting: null,
  declarations: 0,
  refusedImage: null,
  code: null,
  inputs: null,
  limits: { minutes: null, costMicroUsd: null, ...step.limits },
  spent: nothingSpent,
  queue: null,
  session: null,
  delivery: null,
  resends: 0,
  preservations: 0,
  publication: newPublication(step, occurrences),
  result: null,
});

/** What the process does next, from what is recorded. */
export const advanceFrom = (
  process: Process,
  { occurrences, decisions }: Pick<Progress, "occurrences" | "decisions">,
): Advance =>
  advance(process, "implement", {
    results: new Map(
      occurrences.flatMap(({ position, result }) => (result ? [[position, result]] : [])),
    ),
    decisions: new Map(decisions.map((each) => [each.position, each])),
  });

/** What the process says of an activity that is due, and that an agent does. */
export const agentStepAt = (process: Process, run: Run, position: Position): AgentStep =>
  advanceFrom(process, run).due.find((each) => each.position === position)!.step as AgentStep;

/** What was published for the team to see takes the place of what the end shows. */
const endAt = (
  { step, position }: { readonly step: EndStep; readonly position: Position },
  occurrences: readonly Occurrence[],
): Progress["end"] => ({
  position,
  outcome: step.outcome,
  show:
    occurrences.findLast(({ publication }) => publication !== null)?.publication?.show ??
    step.show.flatMap((each) => shownItem(each, occurrences)),
});

/** Adds what comes next. */
export const follow = <Known extends Progress>(run: Known, next: Advance, now: string): Known => ({
  ...run,
  occurrences: [
    ...run.occurrences,
    ...next.due.map((each) => newOccurrence(each, run.occurrences, now)),
  ],
  decisions: [...run.decisions, ...next.decisions],
  end: next.end && endAt(next.end, run.occurrences),
});

/** Throws for a process that has nothing to do and does not end. The Definition refuses one. */
export function firstProgress(process: Process, now: string): Progress {
  const nothing: Progress = { occurrences: [], decisions: [], end: null, stops: [] };
  const next = advanceFrom(process, nothing);
  if (next.due.length === 0 && !next.end)
    throw new Error("the process stops before its first activity");
  return follow(nothing, next, now);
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
  {
    level,
    reserve,
    startedAt,
  }: {
    readonly level: LevelOrder;
    readonly reserve: ReserveOrder | undefined;
    readonly startedAt: string;
  },
  progress: Progress,
): Run {
  return {
    request,
    startedAt,
    level,
    reserve: reserve ?? { version: 1, ...request.reserve },
    allocation: request.allocation,
    need: null,
    provided: [],
    lastEvent: 0,
    owed: [],
    sandbox: null,
    retained: null,
    invocations: [],
    resolvedStops: [],
    askedAlone: [],
    ...progress,
    outcome: null,
    finishedAt: null,
  };
}
