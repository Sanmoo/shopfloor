import type { Around, ChangeAroundActivity } from "@factory/execution/api/change-around-activity";
import type { ActivityRef, ToolAnswer, ToolCall } from "@factory/execution/api/types";
import type { DeclarationFile } from "@factory/resources/api/types";
import type { Change, Outcome } from "../domain/change.ts";
import type { Comment, Seen, Written } from "../domain/comment.ts";
import type { Cycle, Followed, Reading } from "../domain/cycle.ts";
import type { CheckoutState, Faults, TipsRead } from "../domain/inspection.ts";
import type { OwnPullRequest, Sighting } from "../domain/own-pull-request.ts";
import type { Publication } from "../domain/publication.ts";
import type { PullRequest } from "../domain/pull-request.ts";
import type { Repository, RepositoryIdentity } from "../domain/repository.ts";

type Kind = { readonly kind: string };
/** Who asked, when and for what. `id`: of the command. */
export type Receipt = {
  readonly id: string;
  readonly at: string;
  readonly author: string;
  readonly act: string;
  readonly input: object;
};
/** What each command of the team was answered. */
export type Receipts = {
  /** undefined: it is a new one. */
  given<Answer extends Kind>(receipt: Receipt): Answer | { readonly kind: "conflict" } | undefined;
  keep(receipt: Receipt, answer: Kind): void;
};
/** In the repositories, `receipt`: of the command that asks for it. It is kept with the answer `accepted`, in the same transaction. */

/** By the unit. */
export type ChangeRepository = {
  /** Throws when the record is damaged. */
  find(unit: string): Change | undefined;
  /** The same, and never throws because of a damaged record. */
  read(unit: string): Change | "damaged" | undefined;
  /** From the first to the last. Never throws because of a damaged record. */
  all(): readonly {
    readonly unit: string;
    readonly branch: string;
    readonly change: Change | "damaged";
  }[];
  /** Whether a unit of that repository has the name, also when its record is damaged. */
  isNameTaken(change: Pick<Change, "repository" | "branch">): boolean;
  /** Throws if the unit exists, or if another one of the repository has the name of the branch. */
  create(unit: string, change: Change): void;
  /** One transaction. Throws if the unit does not exist. `answered`: kept with the change; throws if the request already has an answer. */
  update(unit: string, decide: (current: Change) => Change, answered?: Answered): void;
  /** The ones where another module still has to be told something, or the team asked for one more try. Without the ones whose record cannot be read. */
  owing(): readonly { readonly unit: string; readonly change: Change }[];
  /** The ones where something was seen in a sandbox, and is not all here. The same. */
  looking(): ReturnType<ChangeRepository["owing"]>;
  /** The units whose record cannot be read. */
  damaged(): readonly string[];
};

/** By `publicationId`. They throw when a record that they need is damaged. */
export type PublicationRepository = {
  find(id: string): Publication | undefined;
  /** Throws if it exists. */
  create(publication: Publication): void;
  /** One transaction. Throws if it does not exist. */
  update(id: string, decide: (current: Publication) => Publication, receipt?: Receipt): void;
  /** From the oldest to the newest. */
  ofUnit(unit: string): readonly Publication[];
  /** The same, and never throws because of a damaged record. */
  readOfUnit(unit: string): readonly Publication[] | "damaged";
  /** The ones where GitHub or Execution still has to receive something, or GitHub to say whether it did. Without the ones whose record cannot be read. */
  goingOn(): readonly string[];
  /** The units of the ones whose record cannot be read. */
  damaged(): readonly string[];
};

/** By the unit. */
export type OwnPullRequestRepository = {
  /** undefined: nothing of the unit was ever confirmed. Throws when the record is damaged. */
  find(unit: string): OwnPullRequest | undefined;
  /** The same, and never throws because of a damaged record. */
  read(unit: string): OwnPullRequest | "damaged" | undefined;
  /** Creates it, or takes the place of what was there. Throws if another unit has the same pull request. */
  save(unit: string, own: OwnPullRequest, receipt?: Receipt): void;
  /** The ones that a cycle reads: of a unit that goes on, or merged. Not after the outcome of the merge. By the repository. Without the ones whose record cannot be read. */
  followed(): readonly Followed[];
  /** The units where somebody still has to find out the outcome of a merge, or to tell it. The same. */
  unsettled(): readonly string[];
  /** The units whose record cannot be read. */
  damaged(): readonly string[];
};

/** By the unit. */
export type CommentRepository = {
  /** undefined: there was never anything to say. Throws when the record is damaged. */
  find(unit: string): Comment | undefined;
  /** The same, and never throws because of a damaged record. */
  read(unit: string): Comment | "damaged" | undefined;
  /** Creates it, or takes the place of what was there. */
  save(unit: string, comment: Comment, receipt?: Receipt): void;
  /**
   * The units with a pull request where something may have to be written: the ones that go on, and the ones that ended and did not rest yet,
   * or rested before the outcome of the merge. Without the ones whose record cannot be read.
   */
  unsettled(): readonly string[];
  /** The units whose record cannot be read. */
  damaged(): readonly string[];
};

/** Of the last cycle. */
export type CycleRecords = {
  find(): Cycle;
  save(cycle: Cycle): void;
};

/** One request for the Declaration of an attempt. */
export type DeclarationRequest = ActivityRef & { readonly request: number };
/** An attempt, in a sandbox. */
export type PreparationRequest = Omit<Around, "mayModify">;
export type Ready = Extract<
  Awaited<ReturnType<ChangeAroundActivity["prepare"]>>,
  { readonly kind: "ready" }
>;
/** One delivery of an attempt. */
export type InspectionRequest = ActivityRef & { readonly delivery: number };
export type Inspected = Extract<
  Awaited<ReturnType<ChangeAroundActivity["inspect"]>>,
  { readonly kind: "acceptable" | "correctable" | "integrity-lost" }
>;
/** One question about what a sandbox of an attempt has. */
export type PreservationRequest = ActivityRef & { readonly cessation: number };
export type Answered =
  | { readonly request: PreparationRequest; readonly ready: Ready }
  | { readonly request: InspectionRequest; readonly inspected: Inspected }
  | { readonly request: PreservationRequest; readonly outcome: Outcome }
  | { readonly request: ToolCall; readonly told: ToolAnswer }
  | { readonly receipt: Receipt };
/** What was answered for good, by the request. */
export type AnswerRecords = {
  /** The commit whose Declaration was the answer. */
  declaredIn(request: DeclarationRequest): string | undefined;
  /** Throws if the request already has one. */
  keepDeclared(request: DeclarationRequest, commit: string): void;
  /** The commit of the last request that was answered to the attempt. Without one, to the attempts before it, because one that takes the sandbox of another does not ask. */
  lastDeclaredIn(attempt: ActivityRef): string | undefined;
  readyIn(request: PreparationRequest): Ready | undefined;
  inspectedIn(request: InspectionRequest): Inspected | undefined;
  preservedIn(request: PreservationRequest): Outcome | undefined;
  /** What the agent was told, when it asked to save its commits. */
  toldIn(request: ToolCall): ToolAnswer | undefined;
};

/** The local repositories that somebody asked for, by the number. */
export type RepositoryRecords = {
  find(number: number): Repository | undefined;
  /** Creates it, or takes the place of what was there. */
  save(repository: Repository): void;
  /** The ones whose first copy is still to be done. */
  pending(): readonly number[];
};

/** The branch of the target, on GitHub. `node`: null before the first reading, which looks for the name. */
export type Targets = {
  find(target: {
    readonly repository: string;
    readonly node: string | null;
    readonly branch: string;
  }): Promise<
    | { readonly kind: "found"; readonly repository: Omit<Repository, "pending"> }
    | { readonly kind: "no-access" }
    | { readonly kind: "target-missing" }
    | { readonly kind: "inconclusive" }
  >;
};

/** What one sending to GitHub has. */
type Sending = {
  /** `name`: as the last reading gave it. */
  readonly repository: Pick<Repository, "number" | "name">;
  /** The one of the unit. */
  readonly branch: string;
  /** The last question, when all the rest is ready. With `true`, the sending begins at once: who answers it keeps the attempt first. */
  readonly confirm: () => Promise<boolean>;
  readonly signal: AbortSignal;
};
/** Nothing left this machine. `withheld`: `confirm` said no. */
type NotSent = { readonly kind: "withheld" | "limited" | "not-sent" };

/** Where the branches and the pull requests of the team are. It never repeats what it sends. */
export type CodeHost = {
  /** What matters to a branch of the repository, all in one look. `tip`: null without the branch. */
  read(from: {
    readonly repository: RepositoryIdentity;
    readonly branch: string;
    /** `reconciliation`: to know what became of a sending. */
    readonly purpose: "verification" | "reconciliation";
    readonly signal: AbortSignal;
  }): Promise<
    | {
        readonly kind: "read";
        /** The repository now has this name. */
        readonly name: string;
        readonly tip: string | null;
        /** One reference that does not let the branch exist, because its name is a folder of the other. */
        readonly inTheWay: string | null;
        /** All of them, also the closed ones and the ones of others. */
        readonly pullRequests: readonly PullRequest[];
      }
    | { readonly kind: "no-access" | "limited" | "inconclusive" }
  >;
  /**
   * Takes the branch from `expected` to `commit`, which the Installation has. `expected`: null when the branch does not exist yet.
   * Throws, and sends nothing, if a commit of the branch would be lost. `limited` and `not-sent` may come after `confirm` said yes. The other ones that say that nothing was sent never do.
   */
  push(what: Sending & { readonly commit: string; readonly expected: string | null }): Promise<
    | { readonly kind: "confirmed" }
    /** The branch was not at `expected`, and stays as it is. Only a reading says where. */
    | { readonly kind: "moved" }
    /** `reference`: the one in the way, when GitHub says it. */
    | { readonly kind: "name-taken"; readonly reference: string | null }
    /** The App may not write this workflow. */
    | { readonly kind: "workflow-refused"; readonly path: string }
    /** Also when the App may not write there. `message`: only what GitHub wrote. */
    | { readonly kind: "refused"; readonly message: string }
    /** Another one has that name now. Nothing was sent. */
    | { readonly kind: "other-repository" }
    | NotSent
    /** Nobody knows whether it arrived. */
    | { readonly kind: "uncertain" }
  >;
  /** It may also answer that nothing was sent after `confirm` said yes. */
  createPullRequest(
    what: Sending & {
      readonly base: string;
      readonly title: string;
      readonly body: string;
      readonly isDraft: boolean;
    },
  ): Promise<
    | {
        readonly kind: "created";
        readonly pullRequest: Pick<PullRequest, "number" | "node" | "url">;
      }
    /** The branch has an open one to the same target. Only a reading says which. */
    | { readonly kind: "already-exists" }
    | { readonly kind: "refused"; readonly message: string }
    | NotSent
    /** Nobody knows whether it was created. */
    | { readonly kind: "uncertain" }
  >;
  /**
   * The comment that the Factory keeps in the pull request of the unit. `comment`: the one that it knows. Only when that one is no longer there
   * does it look for another, in all that the pull request has.
   */
  readComment(from: {
    readonly repository: RepositoryIdentity;
    readonly unit: string;
    /** The nodes. */
    readonly pullRequest: string;
    readonly comment: string | null;
    readonly purpose: "verification" | "reconciliation";
    readonly signal: AbortSignal;
  }): Promise<
    /** `name`: the one that the repository has now. */
    | ({ readonly kind: "read"; readonly name: string } & Seen)
    | { readonly kind: "no-access" | "limited" | "inconclusive" }
  >;
  /** Creates it, or takes the place of all that it says. It may also answer that nothing was sent after `confirm` said yes. */
  writeComment(
    what: Omit<Sending, "branch"> & {
      readonly pullRequest: number;
      /** null: there is none yet. */
      readonly comment: string | null;
      readonly body: string;
    },
  ): Promise<
    | { readonly kind: "written"; readonly written: Written }
    /** The pull request does not take comments, or the App may not write there. */
    | { readonly kind: "refused"; readonly message: string }
    /** `not-sent`: also when the comment is no longer there. */
    | NotSent
    | { readonly kind: "uncertain" }
  >;
};

/** What became of the pull requests of the Factory on GitHub. */
export type PullRequestReadings = {
  /**
   * One request, for up to 25. `found`: by the node, the ones that came whole. Nobody knows anything new of one that is not there: it did
   * not go away, and it did not change.
   */
  read(
    nodes: readonly string[],
    signal: AbortSignal,
    purpose: "periodic" | "on-demand",
  ): Promise<
    | { readonly kind: "read"; readonly found: ReadonlyMap<string, Sighting> }
    | Exclude<Reading, { readonly kind: "read" }>
  >;
  /** `hourlyCeiling`: in points. null: nobody measured one so large. */
  cycleEnded(cycle: {
    readonly startedAt: string;
    readonly endedAt: string;
    readonly hourlyCeiling: number | null;
  }): void;
};

/** The branch of a repository of GitHub. An abort is a failure. */
type Remote = {
  readonly number: number;
  /** `owner/name`, as it is now. */
  readonly name: string;
  readonly branch: string;
  readonly signal: AbortSignal;
};
/** A commit that a unit keeps. */
type Kept = { readonly number: number; readonly unit: string; readonly commit: string };
type Message = { readonly commit: string; readonly message: string };
type Range = { readonly number: number; readonly commit: string; readonly without: string };
/** `limited`: nothing was tried, and GitHub answers again at `retryAt`. */
export type NotBrought =
  | { readonly kind: "failed" }
  | { readonly kind: "limited"; readonly retryAt: string };

/** One Git repository for each one of GitHub, by the number. What it keeps may exist nowhere else: nothing here deletes a repository. */
export type LocalRepositories = {
  /** Whether the first copy was done. */
  has(number: number): boolean;
  /** The first copy, whole or nothing. Throws, and changes nothing, if the repository is already there. */
  copy(from: Remote): Promise<{ readonly kind: "copied" } | NotBrought>;
  /** Brings the tip of the branch, and keeps it for the unit. `unit`: null when none needs it after the next tip comes. `damaged`: another try will not work either. */
  fetch(
    from: Remote & { readonly unit: string | null },
  ): Promise<
    { readonly kind: "kept"; readonly commit: string } | { readonly kind: "damaged" } | NotBrought
  >;
  /** Keeps for the unit a commit that is already there. */
  keep(kept: Kept): Promise<{ readonly kind: "kept" | "failed" }>;
  /** Whether the unit keeps the commit, with all that it has and `startCommit` does not. `failed`: nobody knows. */
  check(
    kept: Kept & { readonly startCommit: string },
  ): Promise<{ readonly kind: "whole" | "damaged" | "failed" }>;
  /**
   * Lends a file of Git with these commits of the unit, by their references, and all that comes before them. It is gone after `use`.
   * `full`: this machine has no room for it. `path-refused`: `git` never writes the files of `commit`, because of a name that one of them has.
   */
  bundle<Answer>(
    from: Kept & { readonly others: readonly string[]; readonly signal: AbortSignal },
    use: (path: string) => Promise<Answer>,
  ): Promise<
    | { readonly kind: "used"; readonly answer: Answer }
    | { readonly kind: "damaged" | "full" | "path-refused" | "failed" }
  >;
  /** Keeps for the unit a commit that came from a sandbox, if it is already there, whole. `damaged`: it has more files than any sandbox could get. */
  keepWhole(
    kept: Kept & { readonly startCommit: string },
  ): Promise<{ readonly kind: "kept" | "missing" | "damaged" | "full" | "failed" }>;
  /**
   * Lends a path for a file of Git, and brings these commits from it. Nothing of what comes enters the repository before it is checked, and
   * it leaves nothing behind. `damaged`: the file does not have them, whole and well formed, or one has more files than any sandbox could get. `full`: this machine has no room.
   */
  receive<NotTaken extends { readonly kind: string }>(
    what: Omit<Kept, "commit"> & {
      readonly commits: readonly string[];
      readonly signal: AbortSignal;
    },
    take: (into: string) => Promise<{ readonly kind: "done" } | NotTaken>,
  ): Promise<{ readonly kind: "kept" | "damaged" | "full" | "failed" } | NotTaken>;
  /** Whether `commit` is `tip`, or comes before it. It may not even be here. `failed`: nobody knows. */
  includes(what: {
    readonly number: number;
    readonly tip: string;
    readonly commit: string;
    /** false: a "no" would change nothing. Then, one that is not here is `failed`, and nobody reads all the history. */
    readonly canDeny: boolean;
    readonly signal: AbortSignal;
  }): Promise<{ readonly kind: "yes" | "no" | "failed" }>;
  /** The commits that `commit` has and none of `without` does. `isRelated`: they have one in common. */
  commitsIn(
    range: Omit<Range, "without"> & { readonly without: readonly string[] },
  ): Promise<
    | { readonly kind: "read"; readonly commits: readonly string[]; readonly isRelated: boolean }
    | { readonly kind: "failed" }
  >;
  /** What GitHub or the Factory refuses in those commits, also what a later one of them took away. */
  faultsIn(
    range: Range,
  ): Promise<({ readonly kind: "read" } & Faults) | { readonly kind: "failed" }>;
  /** What the agent wrote in those commits. The ones of others may have come with the target, and who makes one again makes it its own. */
  messagesIn(
    range: Range,
  ): Promise<
    { readonly kind: "read"; readonly messages: readonly Message[] } | { readonly kind: "failed" }
  >;
  /** The files of `.github/workflows/` that are not the same in the two commits, also the ones that one of them does not have. */
  workflowsIn(
    range: Range,
  ): Promise<
    { readonly kind: "read"; readonly paths: readonly string[] } | { readonly kind: "failed" }
  >;
  /** Ends what a fall left running, and deletes what it left by halves. Once, before anything else. */
  recover(): Promise<void>;
};

/** Takes the commits of a unit out of the Factory, in a file of Git. Only reads the local repository, and throws when it cannot. */
export type CommitExports = {
  /** true also when nobody could look: then `write` says why. */
  isFolder(path: string): Promise<boolean>;
  /** What the repository keeps for the unit and `startCommit` does not have behind it. `others`: of these, the ones that are not in the branch `base` of the target, nor in `known` or behind one of them. `known`: each one is there. */
  list(from: {
    readonly number: number;
    readonly unit: string;
    readonly base: string;
    readonly startCommit: string;
    readonly known: readonly string[];
  }): Promise<{ readonly commits: readonly string[]; readonly others: readonly string[] }>;
  /** Writes `<into>/<unit>.bundle` with these references and all that they have over `startCommit`, whole or nothing, and never over what is there. `reason`: of the system. */
  write(what: {
    readonly number: number;
    readonly unit: string;
    readonly startCommit: string;
    /** None of them is behind `startCommit`. */
    readonly names: readonly string[];
    readonly into: string;
  }): Promise<
    | { readonly kind: "written"; readonly file: string }
    | { readonly kind: "file-exists" }
    | { readonly kind: "not-written"; readonly reason: string }
  >;
};

/** The files of a commit of a local repository, as they are in Git. `damaged`: something of it is missing. `failed`: nobody knows. */
export type CommittedFiles = {
  /** `path`: from `folder`. More than 1 MiB comes without the content, and with a length above it. `too-large`: so many files that nobody lists them. */
  readFolder(from: {
    readonly number: number;
    readonly commit: string;
    readonly folder: string;
  }): Promise<
    | { readonly kind: "read"; readonly files: readonly DeclarationFile[] }
    | { readonly kind: "missing" | "damaged" | "too-large" | "failed" }
  >;
  /** `into`: an empty folder. Throws if a path of the commit cannot be written inside it. */
  writeAll(from: {
    readonly number: number;
    readonly commit: string;
    readonly into: string;
  }): Promise<{ readonly kind: "written" | "damaged" | "failed" }>;
};

/** The files of a folder of a version of the Definition. */
export type DefinitionFiles = {
  read(from: {
    readonly version: string;
    readonly folder: string;
  }): Promise<
    | { readonly kind: "read"; readonly files: readonly DeclarationFile[] }
    | { readonly kind: "unreadable" }
  >;
};

/** `silent`: it did not answer, and may have done it. `refused`: it answered, and did not do it. */
export type NotDone = { readonly kind: "silent" } | { readonly kind: "refused" };
export type InSandbox = { readonly kind: "done" } | NotDone;
/** `known`: the commits that the Installation already has, with what comes before them. */
type Tip = { readonly sandbox: string; readonly branch: string; readonly known: readonly string[] };
/** `seconds`: for each thing that is asked there, when it is less than the usual. */
type Hurry = { readonly seconds?: number | undefined };
/** Where the agent works. All that is inside belongs to the agent, and so does what it answers. */
export type SandboxWorkspace = {
  /** Where the code is, inside. */
  readonly checkout: string;
  /**
   * Deletes the code that is there, and puts the one of the bundle: `commit` in the branch, `startCommit` as the tip of `base` in `origin`, and the loose commits.
   * After `silent`, `command` may still be running, or arrive later.
   */
  fill(to: {
    readonly sandbox: string;
    readonly command: string;
    readonly bundle: string;
    readonly unit: string;
    readonly branch: string;
    readonly base: string;
    readonly commit: string;
    readonly startCommit: string;
    readonly loose: readonly string[];
  }): Promise<InSandbox>;
  /** `done`: the command does not run, and never will. */
  end(what: { readonly sandbox: string; readonly command: string }): Promise<InSandbox>;
  /** Whether the code is there, and the disk takes a file. Touches nothing of the agent. */
  check(where: { readonly sandbox: string }): Promise<InSandbox>;
  /** What is in the checkout, whatever the agent did to hide it. */
  read(
    where: Tip & {
      /** The current version or, without one, where the unit starts. */
      readonly accepted: string;
    },
  ): Promise<{ readonly kind: "read"; readonly state: CheckoutState } | NotDone>;
  /** Only the commits, while the agent goes on. */
  tips(where: Tip & Hurry): Promise<{ readonly kind: "read"; readonly tips: TipsRead } | NotDone>;
  /**
   * Makes a commit over `base` with all the files that no `.gitignore` covers, and with the ones that are in the index of the agent. Without anything
   * more to save, answers `base`. What the agent has there stays as it is. A repository inside the code is not in the commit. `names`: the first
   * files that cannot be in it, when that is why there is none.
   */
  commitRest(where: {
    readonly sandbox: string;
    readonly base: string;
    readonly message: string;
  }): Promise<
    | { readonly kind: "committed"; readonly commit: string }
    | { readonly kind: "silent" }
    | { readonly kind: "refused"; readonly names: readonly string[] }
  >;
  /** Writes in `into` a file of Git with these commits, without what the Installation already has: the `known` ones, and what comes before them. */
  take(
    what: Hurry & {
      readonly sandbox: string;
      readonly commits: readonly string[];
      readonly known: readonly string[];
      readonly into: string;
    },
  ): Promise<InSandbox | { readonly kind: "too-large" }>;
};

/**
 * What nobody knows now, and why. It says nothing about the repository. `silent`: GitHub did not answer, or not in time. `limited`: it
 * answers again at `retryAt`. `refused`: `reason`, a sentence for the team, says what stopped it.
 */
export type NotRead =
  | { readonly kind: "silent" }
  | { readonly kind: "limited"; readonly retryAt: string }
  | { readonly kind: "refused"; readonly reason: string };
/** `signal`: aborts at `deadlineAt`, at the stop of the module, and when the work ends or throws. */
export type WithDeadline = <T>(
  deadlineAt: string,
  work: (signal: AbortSignal) => Promise<T>,
) => Promise<T>;
/** `too-many`: every regular file comes empty, because nobody brought the contents. It never serves. */
export type FolderRead =
  | { readonly kind: "read" | "too-many"; readonly files: readonly DeclarationFile[] }
  | { readonly kind: "missing" | "too-large" }
  | NotRead;
/** What a Definition names on GitHub, before anybody uses it. Keeps nothing. An abort is silence. */
export type CandidateTargets = {
  /** One query for all of them, the list of where the App is if one is public, and what the App may do in each one. The answers come in the same order. `permissions`: null when nobody knows. */
  look(
    asked: readonly { readonly repository: string; readonly branch: string }[],
    signal: AbortSignal,
  ): Promise<{
    readonly permissions: Readonly<Record<string, string>> | null;
    readonly repositories: readonly (
      | {
          readonly kind: "found";
          /** `owner/name`, as it is now. */
          readonly name: string;
          readonly isArchived: boolean;
          /** Whether the App is installed in it. GitHub shows a public one also without that, and the permissions say nothing of it. */
          readonly hasApp: boolean | NotRead;
          readonly hasBranch: boolean;
        }
      | { readonly kind: "missing" }
      | NotRead
    )[];
  }>;
  /** The files of a folder in the tip of a branch, which exists. */
  readFolder(from: {
    readonly name: string;
    readonly branch: string;
    readonly folder: string;
    readonly signal: AbortSignal;
  }): Promise<FolderRead>;
};
