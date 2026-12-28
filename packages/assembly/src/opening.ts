import { lstatSync } from "node:fs";
import { join } from "node:path";
import { describe } from "@factory/shared/log";
import type { Context, Modules, Open } from "./modules.ts";
import type { ModuleRecords } from "./records.ts";

/** The database of a module does not open. `file`: from the root. `reason`: without a full stop, because it goes in the middle of a
 *  sentence. `isDamaged`: only the team can solve it. If not, it is of the storage, and may pass. */
export type Unopened = {
  readonly file: string;
  readonly reason: string;
  readonly isDamaged: boolean;
};

export class UnopenedDatabases extends Error {
  readonly databases: readonly Unopened[];
  constructor(databases: readonly Unopened[], options?: ErrorOptions) {
    super(databases.map(({ file, reason }) => `${file}: ${reason}`).join("; "), options);
    this.databases = databases;
  }
}

const fileOf = (module: string) => join("records", module, "records.db");

export function isMissing(path: string): boolean {
  try {
    lstatSync(path);
    return false;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "ENOENT";
  }
}

const fileFailures = ["ENOSPC", "EDQUOT", "EIO", "EROFS", "EACCES", "EPERM"];
// The primary codes: READONLY, IOERR, FULL and CANTOPEN; and, of a damaged file, CORRUPT and NOTADB.
const databaseFailures = [8, 10, 13, 14];
const damages = [11, 26];

/** The primary code of SQLite, which is the low byte of an extended one. 0: the error is not of SQLite. */
function primaryOf(error: unknown): number {
  const { code, errcode = 0 } = error as { code?: string; errcode?: number };
  return code === "ERR_SQLITE_ERROR" ? errcode & 0xff : 0;
}

/** A full disk or a folder without permission, for example: it may pass, and there is no record to repair. */
export function isStorageFailure(error: unknown): boolean {
  if (error instanceof UnopenedDatabases) {
    return error.databases.some(({ isDamaged }) => !isDamaged);
  }
  const { code = "" } = error as { code?: string };
  return fileFailures.includes(code) || databaseFailures.includes(primaryOf(error));
}

/** undefined: it is not a failure of the storage. */
function unopenedBy(error: unknown, root: string, module: string): Unopened | undefined {
  const primary = primaryOf(error);
  if (![...databaseFailures, ...damages].includes(primary)) return undefined;
  const file = fileOf(module);
  if (isMissing(join(root, file))) return { file, reason: "o arquivo não existe", isDamaged: true };
  const isDamaged = damages.includes(primary);
  return { file, reason: isDamaged ? "ele está estragado" : describe(error), isDamaged };
}

/** Every database that this Release cannot use. Changes none of them. */
function unopenedIn(root: string, modules: Readonly<Record<string, ModuleRecords>>): Unopened[] {
  return Object.entries(modules).flatMap(([module, { recordsVersion }]) => {
    try {
      const { found, expected } = recordsVersion(join(root, "records", module));
      if (found === expected) return [];
      const reason =
        found === 0 ? "ele está vazio" : `ele é da versão ${found}, e não da ${expected}`;
      return [{ file: fileOf(module), reason, isDamaged: true }];
    } catch (error) {
      const unopened = unopenedBy(error, root, module);
      if (unopened) return [unopened];
      throw error;
    }
  });
}

/** `work` opens the database of the module, or is the first to use it. */
export async function withDatabase<T>(
  root: string,
  module: string,
  work: () => Promise<T>,
): Promise<T> {
  try {
    return await work();
  } catch (error) {
    const unopened = unopenedBy(error, root, module);
    throw unopened ? new UnopenedDatabases([unopened], { cause: error }) : error;
  }
}

/** In the place of a module: whatever is called in its contracts throws. */
function unavailable(error: UnopenedDatabases): object {
  return new Proxy(() => Promise.reject(error), {
    // `then` would make a promise of it, for who waits for the module.
    get: (_, name) => (name === "then" ? undefined : unavailable(error)),
  });
}

/** Creates every module, if all the databases serve. They close with `ending`, from the last to the first. In the mode `cli` this is
 *  all: nobody recovers nor starts. With `lose`, a module whose database does not open is only told to it, and its contracts throw. */
export async function openModules(
  modules: Modules,
  context: Context,
  ending: AsyncDisposableStack,
  lose?: (database: Unopened) => void,
): Promise<Awaited<ReturnType<Modules["create"]>>> {
  const { root } = context;
  const unopened = unopenedIn(root, modules.records);
  if (unopened.length > 0 && !lose) throw new UnopenedDatabases(unopened);

  const open: Open = async (name, create) => {
    try {
      const found = unopened.filter(({ file }) => file === fileOf(name));
      if (found.length > 0) throw new UnopenedDatabases(found);
      return ending.adopt(await withDatabase(root, name, create), (module) => module.close());
    } catch (error) {
      if (!lose || !(error instanceof UnopenedDatabases)) throw error;
      error.databases.forEach(lose);
      return unavailable(error) as Awaited<ReturnType<typeof create>>;
    }
  };
  return await modules.create(context, open);
}
