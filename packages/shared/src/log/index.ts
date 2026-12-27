import { inspect } from "node:util";
import type { Clock } from "../clock/index.ts";
import { maskSecrets } from "../secret-shapes/index.ts";

export type Log = (entry: { code: string; error?: unknown } & Record<string, unknown>) => void;

// The primary result codes: FULL, IOERR, CORRUPT, NOTADB, READONLY and CANTOPEN.
const sqliteFailures = new Set([13, 10, 11, 26, 8, 14]);
const fileFailures = new Set(["ENOSPC", "EDQUOT", "EIO", "EROFS"]);

function isStorageFailure(error: unknown, seen = new Set<unknown>()): boolean {
  if (!(error instanceof Error) || seen.has(error)) return false;
  seen.add(error);
  const { code = "", errcode = 0 } = error as { code?: string; errcode?: number };
  // Of a `SuppressedError`: what failed while closing, and what had failed before.
  const { error: closing, suppressed } = error as Partial<SuppressedError>;
  return (
    fileFailures.has(code) ||
    // The low byte of an extended code is the primary one.
    (code === "ERR_SQLITE_ERROR" && sqliteFailures.has(errcode & 0xff)) ||
    [error.cause, closing, suppressed].some((inner) => isStorageFailure(inner, seen))
  );
}

// `inspect` writes a line break as `\n`, and the `n` would join the credential that comes after it.
const inspectError = (error: unknown): string =>
  inspect(error, { depth: 10 }).replace(/\\([bfnrtv]|x[0-9A-F]{2})/g, "$& ");

/** One JSON line in stderr, with `at`, `module` and `code`. A failure of the storage calls `onStorageFailure`, once. */
export function createLog(
  module: string,
  clock: Clock,
  onStorageFailure: () => void,
  write: (line: string) => void = (line) => process.stderr.write(`${line}\n`),
): Log {
  let isStorageLost = false;
  return ({ error, ...entry }) => {
    const line = {
      ...entry,
      at: clock.now().toString({ fractionalSecondDigits: 3 }),
      module,
      // The stack, the cause and the fields of the error, which JSON would leave out.
      error: error === undefined ? undefined : inspectError(error),
    };
    write(
      JSON.stringify(line, (_key, value: unknown) => {
        if (typeof value === "bigint") return String(value);
        return typeof value === "string" ? maskSecrets(value) : value;
      }),
    );
    if (isStorageLost || !isStorageFailure(error)) return;
    isStorageLost = true;
    onStorageFailure();
  };
}

/** One line, up to 500 characters, without credentials. */
export function describe(error: unknown): string {
  return maskSecrets(String(error)).replace(/\s+/g, " ").slice(0, 500);
}
