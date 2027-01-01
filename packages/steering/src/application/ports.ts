import type { DefinitionVersion } from "@factory/definition/api/types";
import type { Given, Reply } from "../domain/commands/given.ts";
import type { Cycle } from "../domain/cycle.ts";
import type { Repository, Source } from "../domain/source.ts";
import type { Authorship } from "../domain/ticket/authorship.ts";
import type { WrittenComment } from "../domain/ticket/request.ts";
import type { Drawn } from "../domain/ticket/entry.ts";
import type { Outcome, Readings } from "../domain/readings.ts";
import type { Binding, Page, Ticket } from "../domain/ticket/ticket.ts";
import type { Refusal } from "../domain/trouble.ts";
import type { Receiver } from "../domain/work/debts.ts";
import type { Work } from "../domain/work/work.ts";

/** A command of the team. The same identity has no second effect. `input`: what makes another command of it. */
export type Receipt = {
  readonly id: string;
  readonly at: string;
  readonly author: string;
  readonly act: string;
  readonly input: object;
};
type Conflict = { readonly kind: "conflict" };

/** A unit that did not end. `use`: how the team knows it, as `acme/app#41 (w1)`. Only `binding` needs the document. */
export type LiveUnit = {
  readonly use: string;
  readonly definition: DefinitionVersion;
  /** null: the record is damaged. */
  readonly binding: Binding | null;
};

/** `reference`: in lower case. `source`: the number of the repository. */
type ListedTicket = {
  readonly id: string;
  readonly reference: string;
  readonly source: number;
  readonly ticket: Ticket | "damaged";
};

/** By the identity. */
export type TicketRepository = {
  find(id: string): Ticket | "damaged" | undefined;
  /** The identity of the one that the team knows by this reference, in any case. Also of a damaged one. */
  named(reference: string): string | undefined;
  /** Throws if the ticket exists. */
  create(id: string, ticket: Ticket): void;
  /** Throws if the ticket does not exist, or if its record is damaged. */
  /** `draw`: 12 characters that the Installation never drew, recorded in the same transaction. */
  update(id: string, decide: (current: Ticket, draw: () => string) => Ticket): void;
  /** As `update`, and only once for each identity: after that, it changes nothing, and answers as the first time. */
  obey<A extends { readonly kind: string }>(
    id: string,
    receipt: Receipt,
    decide: (current: Ticket) => { readonly aggregate: Ticket; readonly answer: A },
  ): A | Conflict;
  /** Whether `obey` already had this identity. */
  hasObeyed(command: string): boolean;
  /** What came of a command that is over. */
  replyTo(command: string): Reply | undefined;
  /** The last ones that the team gave to a ticket, in the order in which they came. `open`: the ones that the ticket still has. */
  lastCommands(id: string, open: readonly Given[], count: number): readonly Given[];
  /** As `update`, for who opens a unit: nobody else gets what is given here, and the bindings get another revision. */
  admit(id: string, decide: (current: Ticket, drawn: Drawn) => Ticket): void;
  /** A number that rises with every unit that opens, and with nothing else. */
  bindings(): number;
  /** Also the ones of the damaged records. */
  openUnits(): readonly LiveUnit[];
  /** The ticket where this unit is open. undefined: none, or its record is damaged. */
  withUnit(unit: string): Ticket | undefined;
  /** Whether a ticket of the Installation ever opened it. */
  knowsUnit(unit: string): boolean;
  /** The digest of every content that a ticket, a Work or a reading mentions. null: a record is damaged, and nobody knows all of them. */
  mentioned(): ReadonlySet<string> | null;
  /** Without the damaged ones. By the identity. */
  observed(): readonly { readonly id: string; readonly ticket: Ticket }[];
  /** The same ones, with the damaged ones, in the order in which the Factory found them. */
  listed(): readonly ListedTicket[];
  /** Also the ones that nobody observes any more. */
  all(): readonly ListedTicket[];
  /** The numbers of the repositories of the observed ones. Also of the damaged ones. */
  observedSources(): ReadonlySet<number>;
  /** The ones whose last observation is still to be followed, or with a command that nobody decided. Also the damaged ones. */
  owing(): readonly string[];
  /** The commands that others still have to carry out. Without the ones of a damaged ticket, which tells by itself that it is. */
  carrying(): readonly { readonly ticket: string; readonly command: string }[];
  /** The ones with an effect that has another step to come. Also the damaged ones. */
  withEffects(): readonly string[];
};

/** A question of an agent. `item`: its number in the source, or null when it asks for none there. */
export type ReadingCall = {
  readonly unit: string;
  readonly call: string;
  readonly occurrence: string;
  readonly item: number | null;
};

/** What the agents of each unit read of the tracker. */
export type ReadingRepository = {
  /** Without any reading yet, an empty one. */
  find(unit: string): Readings | "damaged";
  /** Answers what stays. Throws if the record is damaged. */
  update(unit: string, decide: (current: Readings) => Readings): Readings;
  /** What the call heard. undefined: it was not answered yet. */
  outcomeOf(unit: string, call: string): Outcome | undefined;
  /** Throws if the call has one, or if the record of the unit is damaged. */
  answered(call: ReadingCall, outcome: Outcome): void;
};

/** By the unit. */
export type WorkRepository = {
  find(unit: string): Work | "damaged" | undefined;
  /** Throws if the unit has one, or if its cycle of the ticket has. */
  create(unit: string, work: Work): void;
  /** Throws if there is none, or if its record is damaged. */
  update(unit: string, decide: (current: Work) => Work): void;
  /** The ones that did not end. Also the damaged ones. */
  going(): readonly string[];
  /** All the ones of a ticket, the oldest first. */
  ofTicket(ticket: string): readonly {
    readonly unit: string;
    readonly cycle: number;
    readonly work: Work | "damaged";
  }[];
  /**
   * With the damaged ones. `active`: in the order of the queue. `ended`: the last one first. `may-need-person`: the active ones, and the ended ones that
   * could not save everything. `limit`: at most that many, or null for all. Nothing is read of the others.
   */
  listed(
    which: "active" | "ended" | "may-need-person",
    limit: number | null,
  ): readonly { readonly unit: string; readonly work: Work | "damaged" }[];
  /** The ones whose end waits for a reading of the pull requests. Also the damaged ones. */
  awaitingReading(): readonly { readonly ticket: string; readonly unit: string }[];
  /** The ones that owe something to somebody, also after they ended. Also the damaged ones. */
  owing(): readonly { readonly unit: string; readonly receivers: readonly Receiver[] }[];
  /** The ones that wait for a slot, in the order in which they get one. Also the damaged ones. */
  contesting(): readonly string[];
  /** The ones with a run on its way to Execution. Also the damaged ones. */
  starting(): readonly { readonly unit: string; readonly run: string }[];
  /** The open units that have no Work yet. That one is missing is all that the ticket owes to it: nothing else has to be recorded. */
  toBeBorn(): readonly { readonly ticket: string; readonly unit: string }[];
};

/** The files with the text of the requests and of the readings. */
export type Contents = {
  /** Answers its digest, only when it is on disk. */
  add(text: string): Promise<string>;
  /** null: the file is not there, cannot be read, or is no longer what was written. */
  read(digest: string): Promise<string | null>;
  /** Removes the others. */
  keepOnly(digests: ReadonlySet<string>): Promise<void>;
};

/** What belongs to no ticket. */
export type CycleRecords = {
  cycle(): Cycle;
  /** `sources`: take the place of all of them. Without it, they stay. */
  saveCycle(cycle: Cycle, sources?: readonly Source[]): void;
  sources(): readonly Source[];
  /** The one of a repository, by its number. Every Work asks for it in each look of the work loop. */
  source(repository: number): Source | undefined;
};

/** `node`: null to look for the name. `label`: null to read only the repository, and not its issues. */
export type SourceToRead = {
  readonly repository: string;
  readonly node: string | null;
  readonly label: string | null;
};
/** An open issue with the label. */
export type Discovered = { readonly node: string; readonly createdAt: string };
/** `issue` is the identity: digits. */
export type ReadItem = { readonly node: string } & (
  | {
      readonly kind: "found";
      readonly sentAt: string;
      readonly issue: string;
      readonly number: number;
      readonly repository: number;
      readonly page: Page;
      readonly isOpen: boolean;
      readonly hasSubIssues: boolean;
      readonly labels: readonly string[];
    }
  /** Nothing came in its place. */
  | { readonly kind: "missing" }
  /** It came with an error, or in a form that nobody expects. */
  | { readonly kind: "unread" }
);
export type Batch = {
  /** Why a part of it did not come. What came is here anyway. */
  readonly refusal: Refusal | null;
  /** One for each source that was asked for. null: it did not come. */
  readonly sources: readonly ({
    readonly repository: Repository;
    readonly issues: readonly Discovered[];
  } | null)[];
  /** Without the ones of the part that did not come. */
  readonly items: readonly ReadItem[];
  /** Less than 20% is left. null: GitHub did not say. */
  readonly isQuotaLow: boolean | null;
};

/** An issue. `name`: `owner/name`, as it is now. */
export type Place = { readonly name: string; readonly number: number };
/** What the reading is for. */
export type Purpose = "periodic" | "on-demand" | "verification" | "reconciliation" | "agent-read";
/** `close`: as completed. */
export type Write =
  | { readonly kind: "comment"; readonly body: string }
  | { readonly kind: "remove-label"; readonly label: string }
  | { readonly kind: "close" };
export type Sent =
  /** GitHub says that it is so. Only a reading confirms it. */
  | { readonly kind: "accepted" }
  /** Nobody knows whether it is there. */
  | { readonly kind: "uncertain" }
  /** Nothing happened, and to try again would hear the same. */
  | { readonly kind: "refused"; readonly message: string }
  /** Nothing happened. */
  | { readonly kind: "withheld" }
  | Refusal;

/** Proved: the source has no issue with this number. `outside-source`: it was transferred. */
export type NoIssue = { readonly kind: "outside-source" | "not-an-issue" | "not-found" };
/** An issue, with up to 100 of its comments, the oldest first. */
export type NumberedIssue = {
  readonly kind: "read";
  readonly sentAt: string;
  /** Where it is now. */
  readonly repository: number;
  readonly name: string;
  readonly number: number;
  readonly title: string;
  readonly state: string;
  readonly url: string;
  readonly body: string;
  readonly opener: Pick<WrittenComment, "author" | "isPerson" | "association">;
  readonly comments: readonly Omit<WrittenComment, "isOwn" | "updatedAt">[];
  /** How many there are, with the ones that did not come. */
  readonly total: number;
  /** Where the older ones end. null: there are no others. */
  readonly before: string | null;
};

export type Tracker = {
  /** Asks at least once, also without sources and tickets: only so the quota is known again. */
  readBatch(request: {
    readonly purpose: Purpose;
    readonly sources: readonly SourceToRead[];
    readonly nodes: readonly string[];
    readonly signal: AbortSignal;
  }): Promise<Batch>;
  /** An issue with what was written in it. `comments`: how many. `lastComment`: the identity of the newest one, or 0 without any. */
  readIssue(request: { readonly node: string; readonly signal: AbortSignal }): Promise<
    | {
        readonly kind: "read";
        readonly item: Extract<ReadItem, { kind: "found" }>;
        readonly body: string;
        readonly authorship: Authorship;
        readonly comments: number;
        readonly lastComment: number;
      }
    | Refusal
  >;
  /** An issue for an agent, by its number in the repository `node`. `before`: only the comments older than that. */
  readNumbered(request: {
    readonly node: string;
    readonly number: number;
    readonly before: string | null;
    readonly signal: AbortSignal;
  }): Promise<
    NumberedIssue | { readonly kind: "missing"; readonly name: string } | NoIssue | Refusal
  >;
  /** Why `readNumbered` said that it is missing. `name`: what it answered. */
  readAbsence(request: Place & { readonly signal: AbortSignal }): Promise<NoIssue | Refusal>;
  /** What became of an item that the batch did not bring. `name`: `owner/name`, as it is now. */
  readMissing(request: {
    readonly name: string;
    readonly number: number;
    readonly signal: AbortSignal;
  }): Promise<{ readonly kind: "gone"; readonly sentAt: string } | Refusal>;
  /**
   * Up to 100, the oldest first, from the ones written at `from` on: that one, and older ones that were edited, may come again.
   * `page`: without it, the first one.
   */
  readComments(
    request: Place & {
      readonly from: string | null;
      readonly page?: number;
      readonly purpose: Purpose;
      readonly signal: AbortSignal;
    },
  ): Promise<
    | {
        readonly kind: "read";
        readonly comments: readonly WrittenComment[];
        readonly hasMore: boolean;
      }
    | Refusal
  >;
  /** Whether a person may write in the repository `name`. */
  readAccess(request: {
    readonly name: string;
    readonly login: string;
    readonly purpose: Purpose;
    readonly signal: AbortSignal;
  }): Promise<{ readonly kind: "read"; readonly mayWrite: boolean } | Refusal>;
  /** `confirm` is called at the last moment, and only if everything else is ready. */
  send(
    request: Place & {
      readonly write: Write;
      readonly confirm: () => Promise<boolean>;
      readonly signal: AbortSignal;
    },
  ): Promise<Sent>;
  cycleEnded(cycle: {
    readonly startedAt: string;
    readonly endedAt: string;
    readonly hourlyCeiling: number | null;
  }): void;
};
