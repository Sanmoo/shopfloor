import type { Series } from "@factory/shared/retry";
import type { Revision } from "../domain/configuration.ts";
import type { Control } from "../domain/control.ts";
import type { FileReading } from "../domain/situation.ts";

/** The files of the Installation. Every path is absolute. What it creates is only of the user. */
export type InstallationFolder = {
  has(path: string): Promise<boolean>;
  createFolder(path: string): Promise<void>;
  /** The whole content or none. Replaces what is there. */
  write(path: string, content: string): Promise<void>;
  /** Only a regular file, up to 64 KiB. */
  read(path: string): Promise<FileReading>;
};

/** Who has the lock of the Installation, by what is written in its file. */
export type Holder = { readonly holder: "controller" | "cli"; readonly pid: number };

export type InstallationLock = {
  /** Does not wait. The file already says that it is of this process. null: another one has it. */
  take(holder: Holder["holder"]): { release(): void } | null;
  /** What the file says, which may still be of who had the lock before. null: nothing readable. */
  read(): Holder | null;
  isAlive(pid: number): boolean;
};

export type Clock = { elapsed(): number; sleep(ms: number): Promise<void> };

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
/** What is saved in the same transaction and is not the aggregate. `change`: the other modules have to read again, and hear of it
 *  at once, also the ones whose last notice failed. `forget`: the object of the loop is over, with what failed in it. */
export type TechnicalRecord =
  | { readonly kind: "change" }
  | { readonly kind: "forget"; readonly object: string };
export type Decision<Aggregate, A extends Answer> = {
  readonly aggregate: Aggregate;
  readonly answer: A;
  readonly records: readonly TechnicalRecord[];
};

export type Configurations = {
  /** The revision in force. undefined: nobody applied one yet. */
  find(): Revision | undefined;
  /** From the newest to the oldest. */
  all(): readonly Revision[];
  /** One transaction. Throws if there is already a revision with this number. There is no `update`: a revision never changes. */
  create<A extends Answer>(decision: Decision<Revision, A>, receipt: Receipt): A | Conflict;
};

/** There is always one: the records are born with it. */
export type Controls = {
  find(): Control;
  /** One transaction: loads, applies `decide`, saves. */
  update<A extends Answer>(
    decide: (current: Control) => Decision<Control, A>,
    receipt?: Receipt,
  ): A | Conflict;
};

export type TechnicalRecords = {
  /** The answer already given to this command. */
  received<A extends Answer>(receipt: Receipt): A | Conflict | undefined;
  /** Keeps an answer that changes no aggregate, as a refusal. */
  keep<A extends Answer>(receipt: Receipt, answer: A): A | Conflict;
  /** The number of the last change. */
  lastChange(): number;
  /** The last change that this participant answered. 0: none. */
  noted(participant: string): number;
  /** One transaction. */
  note(participant: string, change: number): void;
};

/** What the work loop runs. `mark`: what is pending. */
export type Operation = {
  readonly name: string;
  readonly mark: string;
  readonly series?: Series;
  run(): Promise<void | { waitSeconds: number }>;
};

export type InstallationAdapters = {
  readonly folder: InstallationFolder;
  readonly lock: InstallationLock;
};
