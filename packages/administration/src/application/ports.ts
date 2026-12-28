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

export type InstallationAdapters = {
  readonly folder: InstallationFolder;
  readonly lock: InstallationLock;
};
