import type { DefinitionVersion } from "@factory/definition/api/types";
import type { Cycle } from "../domain/cycle.ts";
import type { Repository, Source } from "../domain/source.ts";
import type { WrittenComment } from "../domain/ticket/request.ts";
import type { Drawn } from "../domain/ticket/entry.ts";
import type { Binding, Page, Ticket } from "../domain/ticket/ticket.ts";
import type { Refusal } from "../domain/trouble.ts";

/** A unit that did not end. `use`: how the team knows it, as `acme/app#41 (w1)`. Only `binding` needs the document. */
export type LiveUnit = {
  readonly use: string;
  readonly definition: DefinitionVersion;
  /** null: the record is damaged. */
  readonly binding: Binding | null;
};

/** By the identity. */
export type TicketRepository = {
  find(id: string): Ticket | "damaged" | undefined;
  /** Throws if the ticket exists. */
  create(id: string, ticket: Ticket): void;
  /** Throws if the ticket does not exist, or if its record is damaged. */
  /** `draw`: 12 characters that the Installation never drew, recorded in the same transaction. */
  update(id: string, decide: (current: Ticket, draw: () => string) => Ticket): void;
  /** As `update`, for who opens a unit: nobody else gets what is given here, and the bindings get another revision. */
  admit(id: string, decide: (current: Ticket, drawn: Drawn) => Ticket): void;
  /** A number that rises with every unit that opens, and with nothing else. */
  bindings(): number;
  /** Also the ones of the damaged records. */
  openUnits(): readonly LiveUnit[];
  /** Whether a ticket of the Installation ever opened it. */
  knowsUnit(unit: string): boolean;
  /** The digest of every content that a ticket mentions. null: a record is damaged, and nobody knows all of them. */
  mentioned(): ReadonlySet<string> | null;
  /** Without the damaged ones. By the identity. */
  observed(): readonly { readonly id: string; readonly ticket: Ticket }[];
  /** The ones whose last observation is still to be followed, with its number. Also the damaged ones. */
  owing(): readonly { readonly id: string; readonly observations: number }[];
  /** The ones with an effect that has another step to come. Also the damaged ones. */
  withEffects(): readonly string[];
};

/** The files with the text of the requests. */
export type Contents = {
  /** Answers its digest, only when it is on disk. */
  add(text: string): Promise<string>;
  /** Removes the others. */
  keepOnly(digests: ReadonlySet<string>): Promise<void>;
};

/** What belongs to no ticket. */
export type CycleRecords = {
  cycle(): Cycle;
  /** `sources`: take the place of all of them. Without it, they stay. */
  saveCycle(cycle: Cycle, sources?: readonly Source[]): void;
  sources(): readonly Source[];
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
export type Purpose = "periodic" | "on-demand" | "verification" | "reconciliation";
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
        readonly comments: number;
        readonly lastComment: number;
      }
    | Refusal
  >;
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
