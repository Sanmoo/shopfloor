import type { DefinitionVersion } from "../api/types.ts";
import type { NotRead } from "../domain/diagnostic.ts";
import type { ListedFile } from "../domain/files.ts";
import type { Application, Installation, SourceReading } from "../domain/installation.ts";
import type { KeptVersion } from "../domain/version.ts";

/** `source`: as in the Configuration. `startedAt`: by the `elapsed` of the clock, when the act went to the source. `git` has
 *  60 s from then on, in all the calls of the act together. */
export type Search = { readonly source: string; readonly startedAt: number };

export type ListedCommit = {
  /** Only what is of the Definition. */
  readonly files: readonly ListedFile[];
  /** The bytes of every file of the list, by the path. Only of a list that was accepted. */
  readonly read: () => Promise<
    { readonly kind: "read"; readonly files: ReadonlyMap<string, Uint8Array> } | NotRead
  >;
};

/** The repository of the Definition. Slow: never with a mutex in hand. */
export type DefinitionSource = {
  /** The commit at the tip of the branch. */
  tip(
    search: Search & { readonly branch: string },
  ): Promise<{ readonly kind: "read"; readonly commit: string } | NotRead>;
  /** Fetches the commit, of 40 digits, and lists it to `work`. What was fetched is gone when `work` ends, however it ends. */
  withCommit<T>(
    search: Search & { readonly commit: string },
    work: (listed: ListedCommit) => Promise<T>,
  ): Promise<T | NotRead>;
};

/** The bytes of the kept versions, by their SHA-256: two versions share the files that are the same. */
export type Contents = {
  /** undefined: it is not on disk, the disk does not give it back, or it is no longer what was kept. */
  read(digest: string): Promise<Uint8Array | undefined>;
  /** Answers only when it is on disk. Takes the place of a damaged one. */
  add(content: Uint8Array): Promise<unknown>;
  /** Removes what no version has. Only while recovering, at the start. */
  keepOnly(digests: ReadonlySet<string>): Promise<void>;
  /** Where it is, for a person to look. */
  pathOf(digest: string): string;
  /** A new file, in a folder of someone else, which may not exist yet. */
  copyTo(path: string, content: Uint8Array, isExecutable: boolean): Promise<void>;
};

export type Answer = { readonly kind: string };
export type Conflict = { readonly kind: "conflict" };
/** A command of the team. The same identity gets the same answer, and has no second effect. */
export type Receipt = {
  readonly id: string;
  readonly at: string;
  readonly author: string;
  readonly act: string;
  readonly input: object;
};

export type TechnicalRecords = {
  /** The answer already given to this command. */
  received<A extends Answer>(receipt: Receipt): A | Conflict | undefined;
  /** Keeps an answer that changes no aggregate, as a refusal. */
  keep<A extends Answer>(receipt: Receipt, answer: A): A | Conflict;
};

export type VersionRepository = {
  find(version: DefinitionVersion): KeptVersion | undefined;
  /** One transaction. Throws if it already exists. */
  create(version: KeptVersion): void;
  /** Of every file of every version. */
  digests(): ReadonlySet<string>;
};

export type InstallationRepository = {
  find(): Installation;
  /** The last ones, newest first. */
  history(limit: number): readonly Application[];
  /** One transaction: the version becomes the applied one, the history gets its line, and the command, its answer. */
  update<A extends Answer>(
    decide: (current: Installation) => { readonly application: Application; readonly answer: A },
    receipt: Receipt,
  ): A | Conflict;
  /** One transaction: how the source was found takes the place of the last time. */
  observe(decide: (current: Installation) => SourceReading): void;
};
