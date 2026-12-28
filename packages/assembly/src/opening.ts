import { lstatSync } from "node:fs";
import { join } from "node:path";
import { describe } from "@factory/shared/log";
import type { Context, Modules } from "./modules.ts";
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
    super("a database does not open", options);
    this.databases = databases;
  }
}

const fileOf = (module: string) => join("records", module, "records.db");

function isMissing(path: string): boolean {
  try {
    lstatSync(path);
    return false;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "ENOENT";
  }
}

/** undefined: it is not a failure of the storage. */
function unopenedBy(error: unknown, root: string, module: string): Unopened | undefined {
  const { code, errcode = 0 } = error as { code?: string; errcode?: number };
  // The low byte of an extended code is the primary one: READONLY, IOERR, CORRUPT, FULL, CANTOPEN and NOTADB.
  const primary = errcode & 0xff;
  if (code !== "ERR_SQLITE_ERROR" || ![8, 10, 11, 13, 14, 26].includes(primary)) return undefined;
  const file = fileOf(module);
  if (isMissing(join(root, file))) return { file, reason: "o arquivo não existe", isDamaged: true };
  const isDamaged = primary === 11 || primary === 26;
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

/** Creates every module, if all the databases serve. They close with `ending`, from the last to the first. In the mode `cli` this is
 *  all: nobody recovers nor starts. */
export async function openModules(
  modules: Modules,
  context: Context,
  ending: AsyncDisposableStack,
): Promise<Awaited<ReturnType<Modules["create"]>>> {
  const { root } = context;
  const unopened = unopenedIn(root, modules.records);
  if (unopened.length > 0) throw new UnopenedDatabases(unopened);
  return await modules.create(context, async (name, create) =>
    ending.adopt(await withDatabase(root, name, create), (module) => module.close()),
  );
}
