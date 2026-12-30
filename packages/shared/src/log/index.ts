import { inspect } from "node:util";
import { textOf, type Clock } from "../clock/index.ts";

export type Log = (entry: { code: string; error?: unknown } & Record<string, unknown>) => void;

// The primary result codes: FULL, IOERR, CORRUPT, NOTADB, READONLY and CANTOPEN.
const sqliteFailures = new Set([13, 10, 11, 26, 8, 14]);
const fileFailures = new Set(["ENOSPC", "EDQUOT", "EIO", "EROFS"]);

/** The failure of the storage, which may be inside the error. */
function storageFailureIn(error: unknown, seen = new Set<unknown>()): Error | undefined {
  if (!(error instanceof Error) || seen.has(error)) return undefined;
  seen.add(error);
  const { code = "", errcode = 0 } = error as { code?: string; errcode?: number };
  // The low byte of an extended code is the primary one.
  const isOfSqlite = code === "ERR_SQLITE_ERROR" && sqliteFailures.has(errcode & 0xff);
  if (fileFailures.has(code) || isOfSqlite) return error;
  // Of a `SuppressedError`: what failed while closing, and what had failed before.
  const { error: closing, suppressed } = error as Partial<SuppressedError>;
  return [error.cause, closing, suppressed]
    .map((inner) => storageFailureIn(inner, seen))
    .find((failure) => failure !== undefined);
}

/** One JSON line in stderr, with `at`, `module` and `code`. A failure of the storage calls `onStorageFailure` with it, once. */
export function createLog(
  module: string,
  clock: Clock,
  onStorageFailure: (failure: Error) => void,
  write: (line: string) => void = (line) => process.stderr.write(`${line}\n`),
): Log {
  let isStorageLost = false;
  return ({ error, ...entry }) => {
    const line = {
      ...entry,
      at: textOf(clock.now()),
      module,
      // The stack, the cause and the fields of the error, which JSON would leave out.
      error: error === undefined ? undefined : inspect(error, { depth: 10 }),
    };
    write(
      JSON.stringify(line, (_key, value: unknown) =>
        typeof value === "bigint" ? String(value) : value,
      ),
    );
    const failure = storageFailureIn(error);
    if (isStorageLost || !failure) return;
    isStorageLost = true;
    onStorageFailure(failure);
  };
}

/** One line, up to 500 characters. Never throws. */
export function describe(error: unknown): string {
  let text = "an error without a text";
  try {
    text = String(error);
  } catch {
    // Anything can be thrown, also what does not become text. The log shows it whole.
  }
  return text.replace(/\s+/g, " ").slice(0, 500);
}
