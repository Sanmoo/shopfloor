import type { TurnMessage } from "./agent-port.ts";
import type { LevelOrder, ReserveOrder } from "../domain/orders.ts";
import type { ModelOfAccount, Quota } from "../domain/quota.ts";
import type { Restriction } from "../domain/recording.ts";
import type { Run } from "../domain/run.ts";

export type RunRepository = {
  /** Throws when the record is damaged. */
  find(run: string): Run | undefined;
  /** The same, and never throws because of a damaged record. */
  look(run: string): FoundRun | undefined;
  /** The ones of the unit, in the order in which they began. Never throws because of a damaged record. */
  ofUnit(unit: string): readonly FoundRun[];
  /** The run of the unit that is not final, also when its record is damaged. */
  openOf(unit: string): string | undefined;
  /** Throws if the run exists, or if the unit has another one that is not final. */
  create(run: string, first: Run): void;
  /** Throws if the run does not exist. `restriction`: read in the same transaction, which also writes `records`. */
  update(
    run: string,
    decide: (current: Run, restriction: Restriction) => Run,
    records?: readonly RunRecord[],
  ): void;
  /**
   * The same, for an act that its requester may repeat: what is known answers what it answered, or `conflict` when it asked for something else,
   * and changes nothing. The answer is kept in the same transaction.
   */
  act<Answer extends { readonly kind: string }>(
    run: string,
    act: ReceivedAct,
    decide: (current: Run) => {
      readonly run: Run;
      readonly answer: Answer;
      readonly records?: readonly RunRecord[];
    },
  ): Answer | Conflict;
  /** What it answered, or `conflict`. undefined: nobody asked for it yet. */
  answered(act: ReceivedAct): { readonly kind: string } | undefined;
  /** The one that `update` reads. */
  restriction(): Restriction;
  /** The ones that are not final. Never throws because of a damaged record. */
  open(): readonly FoundRun[];
  /** The same, of the ones with an invocation whose end is not recorded. Also a damaged one: its document does not have to say it. */
  acting(): readonly FoundRun[];
  /** The same, of the ones with an event that somebody did not confirm. */
  owing(): readonly FoundRun[];
  /** The same, of the ones that are not final, or have an event that somebody did not confirm. A final one has no agent. */
  unsettled(): readonly FoundRun[];
  /** The same, of every run. */
  all(): readonly FoundRun[];
  /** The same, of the ones whose record has this text somewhere. */
  citing(text: string): readonly FoundRun[];
  /** The ones whose record is damaged, by the unit of each one. */
  damaged(): readonly { readonly run: string; readonly unit: string }[];
  /** The calls that an invocation began, in order. */
  callsOf(invocation: string): readonly Call[];
  /** Of these messages, the ones that no run counted, each one once. */
  uncounted<Message extends CountedId>(messages: readonly Message[]): readonly Message[];
};
/** `id`: made by who asks. `input`: all that it asks for. */
export type ReceivedAct = { readonly id: string; readonly name: string; readonly input: object };
type Conflict = { readonly kind: "conflict" };
export type FoundRun =
  | { readonly id: string; readonly run: Run }
  | { readonly id: string; readonly damaged: true };
/**
 * `delegation` null: the agent of the activity. `mayRun`: nothing proved that what it began in the sandbox stopped. It is so while the call
 * is open, and also after an end without the answer of the sandbox.
 */
export type Call = {
  readonly number: number;
  readonly delegation: string | null;
  readonly tool: string;
  readonly endedAt: string | null;
  readonly mayRun: boolean;
};
export type CountedId = { readonly session: string; readonly id: string };

/** What a run records out of its document, in the same transaction. */
export type RunRecord =
  /** The identity of the call, for Resources and for the agent, is `<invocation>/<number>`. */
  | ({ readonly kind: "call-started"; readonly invocation: string; readonly at: string } & Omit<
      Call,
      "endedAt" | "mayRun"
    >)
  | {
      readonly kind: "call-ended";
      readonly invocation: string;
      readonly number: number;
      readonly at: string;
      /** true: the sandbox did not answer it, or refused. */
      readonly mayRun: boolean;
    }
  /** Throws if it was already counted. */
  | ({ readonly kind: "message-counted" } & CountedId)
  /** Takes the place of the last one of that model. */
  | ({ readonly kind: "quota" } & ModelOfAccount & Quota)
  /** The object owes nothing more, and its failures are erased. */
  | { readonly kind: "forget"; readonly object: string }
  /** What stopped after failing again and again is tried again, from the start of its series. */
  | { readonly kind: "renew"; readonly object: string; readonly operation: string };

/**
 * What attends an invocation that this Controller began, while its end is not recorded. It is in memory before the invocation is recorded:
 * an invocation without one was cut by a fall.
 */
export type Supervisor = {
  /** From now on every call is refused, no process is created, and the agent was asked to stop. Again: nothing more. */
  halt(): void;
  /** It ends its work for good. An invocation like this without a required end could not record it. */
  isHalted(): boolean;
  /** Whether a tool of the Factory still owes the answer of a call. When it no longer does, wake the object of the invocation. */
  isAwaitingTool(): boolean;
  /** The limits may have changed: looks at them again, with the time that no mark recorded yet. */
  recheck(): void;
  /** The time of the open turn that no mark recorded yet, measured now. Without a turn, 0. */
  unrecordedMs(): number;
  /**
   * One turn, until its delivery or the reason why the invocation has to end is recorded. Without balance, only the reason. A defect asks for the
   * end too, and throws. `signal`: the Controller stops, and nothing more is recorded.
   */
  turn(message: TurnMessage, signal: AbortSignal): Promise<void>;
};
/** By the identity of the invocation. Who begins one puts it here, and its end takes it out. */
export type Supervisors = Map<string, Supervisor>;

/** `rung`: after the time, or as soon as somebody calls `ring`. */
export type SetAlarm = (ms: number) => { readonly rung: Promise<void>; ring(): void };

/** The sessions that the Factory keeps, by the SHA-256 of the content. */
export type SessionStore = {
  /** Answers when the copy is on disk. */
  add(source: { readonly path: string }): Promise<string>;
  pathOf(digest: string): string;
  /** Whether the file is there with that content. Throws when it cannot be read. */
  check(digest: string): Promise<"intact" | "missing" | "altered">;
  /** `into`: a path of anyone. Never writes over anything. `missing`: the kept file went away. `reason`: why the system did not write. */
  copy(
    digest: string,
    into: string,
  ): Promise<"copied" | "file-exists" | "not-a-folder" | "missing" | { readonly reason: string }>;
  remove(digest: string): Promise<void>;
  keepOnly(digests: ReadonlySet<string>): Promise<void>;
};

/** The folders that an agent process uses while it exists. */
export type AgentFolders = {
  /** Without them, nothing. */
  discard(invocation: string): Promise<void>;
  /** What the agents of the run shared. Without it, nothing. */
  discardRun(run: string): Promise<void>;
  /** Only while recovering: erases what was being put together, and the folders of these. */
  clean(over: {
    readonly invocations: ReadonlySet<string>;
    readonly runs: ReadonlySet<string>;
  }): Promise<void>;
};

/** What belongs to no run. Each function that writes is one transaction. */
export type TechnicalRecords = {
  /** The level set for a run that did not start yet. */
  earlyLevel(run: string): LevelOrder;
  /** Takes the place of the last one. */
  keepEarlyLevel(run: string, order: LevelOrder): void;
  /** The reserve set for a run that did not start yet. */
  earlyReserve(run: string): ReserveOrder | undefined;
  /** Takes the place of the last one. */
  keepEarlyReserve(run: string, order: ReserveOrder): void;
  /** What the Installation withholds now. Takes the place of the last one. */
  restrict(restriction: Restriction): void;
  /** The last failure of the model for lack of quota. It may be over. */
  quota(model: ModelOfAccount): Quota | undefined;
  /** Takes the place of the last one. */
  keepQuota(model: ModelOfAccount, quota: Quota): void;
  /** The first instant stays. */
  endUnit(unit: string, endedAt: string): void;
};

/** What an agent needs, put together in this machine: one folder for each activity of each run. */
export type AgentMaterials = {
  /** Always begins from an empty folder: another answer, or a fall, leaves only a part of it. The paths are of this machine. */
  assemble(request: {
    readonly run: string;
    readonly unit: string;
    /** Of the activity, among the ones of the run. */
    readonly folder: string;
    readonly inputs: readonly { readonly path: string; readonly text: string }[];
    /** Of the version of the Definition, by agent. */
    readonly version: string;
    readonly skills: readonly { readonly agent: string; readonly names: readonly string[] }[];
    /** Each one gets a copy, as the agent process sees it. */
    readonly code: readonly { readonly repository: string; readonly commit: string }[];
  }): Promise<
    | {
        readonly kind: "assembled";
        readonly inputs: string;
        readonly skills: readonly { readonly agent: string; readonly path: string }[];
        /** In the order of `code`. */
        readonly copies: readonly string[];
      }
    /** The kept copy of the version is damaged. */
    | { readonly kind: "unreadable" }
    /** The code cannot be read now. */
    | { readonly kind: "inconclusive" }
  >;
  /** The folder is of the agent process from now on, and goes where its end erases it. Answers where each path of `assembled` is now. */
  hand(request: {
    readonly run: string;
    readonly folder: string;
    readonly invocation: string;
  }): Promise<(path: string) => string>;
};
