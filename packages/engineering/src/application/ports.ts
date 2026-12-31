import type { ActivityRef } from "@factory/execution/api/types";
import type { DeclarationFile } from "@factory/resources/api/types";
import type { Change } from "../domain/change.ts";
import type { Repository } from "../domain/repository.ts";

/** By the unit. */
export type ChangeRepository = {
  /** Throws when the record is damaged. */
  find(unit: string): Change | undefined;
  /** Whether a unit of that repository has the name, also when its record is damaged. */
  isNameTaken(change: Pick<Change, "repository" | "branch">): boolean;
  /** Throws if the unit exists, or if another one of the repository has the name of the branch. */
  create(unit: string, change: Change): void;
  /** Throws if the unit does not exist. */
  update(unit: string, decide: (current: Change) => Change): void;
  /** The units whose record cannot be read. */
  damaged(): readonly string[];
};

/** One request for the Declaration of an attempt. */
export type DeclarationRequest = ActivityRef & { readonly request: number };
/** What was answered for good, by the request. */
export type AnswerRecords = {
  /** The commit whose Declaration was the answer. */
  declaredIn(request: DeclarationRequest): string | undefined;
  /** Throws if the request already has one. */
  keepDeclared(request: DeclarationRequest, commit: string): void;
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
  /** Brings the tip of the branch, and keeps it for the unit. `damaged`: another try will not work either. */
  fetch(
    from: Remote & { readonly unit: string },
  ): Promise<
    { readonly kind: "kept"; readonly commit: string } | { readonly kind: "damaged" } | NotBrought
  >;
  /** Keeps for the unit a commit that is already there. */
  keep(kept: Kept): Promise<{ readonly kind: "kept" | "failed" }>;
  /** Whether the unit keeps the commit, with all that it has and `startCommit` does not. `failed`: nobody knows. */
  check(
    kept: Kept & { readonly startCommit: string },
  ): Promise<{ readonly kind: "whole" | "damaged" | "failed" }>;
  /** Ends what a fall left running, and deletes what it left by halves. Once, before anything else. */
  recover(): Promise<void>;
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
