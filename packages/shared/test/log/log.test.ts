import { expect, test, vi } from "vitest";
import { controlledClock } from "../../src/controlled-clock/index.ts";
import { createLog, describe as describeError } from "../../src/log/index.ts";

function memoryLog() {
  const lines: string[] = [];
  const onStorageFailure = vi.fn<(error: Error) => void>();
  const clock = controlledClock("2026-12-24T10:00:00.000Z");
  const log = createLog("steering", clock, onStorageFailure, (line) => lines.push(line));
  return { lines, onStorageFailure, log };
}

test("one JSON line, with at, module, code and the fields", () => {
  const { lines, log } = memoryLog();
  log({ code: "started", note: "a", nested: { list: ["b"] }, count: 1 });

  expect(lines).toHaveLength(1);
  expect(JSON.parse(lines[0]!)).toEqual({
    at: "2026-12-24T10:00:00.000Z",
    module: "steering",
    code: "started",
    note: "a",
    nested: { list: ["b"] },
    count: 1,
  });
});

test("an error goes in the same line, with its stack and cause", () => {
  const { lines, log } = memoryLog();
  const cause = new Error("refused");
  log({ code: "failed", error: new Error("could not push", { cause }) });

  expect(lines).toHaveLength(1);
  expect(lines[0]).not.toContain("\n");
  const { error } = JSON.parse(lines[0]!) as { error: string };
  expect(error).toContain("Error: could not push\n    at ");
  expect(error).toContain("[cause]: Error: refused\n");
});

test("a chain of five causes goes whole", () => {
  const { lines, log } = memoryLog();
  let error = new Error("cause 5");
  for (const level of [4, 3, 2, 1, 0]) error = new Error(`cause ${level}`, { cause: error });
  log({ code: "failed", error });

  expect(lines[0]).toContain("[cause]: Error: cause 5");
});

test("a circular cause does not stop the log", () => {
  const { lines, onStorageFailure, log } = memoryLog();
  const error = new Error("first");
  error.cause = new Error("second", { cause: error });
  log({ code: "failed", error });

  expect(lines).toHaveLength(1);
  expect(onStorageFailure).not.toHaveBeenCalled();
});

test("a bigint in a field goes as text", () => {
  const { lines, log } = memoryLog();
  log({ code: "started", size: 1n });

  expect(JSON.parse(lines[0]!)).toMatchObject({ size: "1" });
});

test("without `write`, the line goes to stderr", () => {
  const stderr = vi.spyOn(process.stderr, "write").mockReturnValue(true);
  try {
    createLog("steering", controlledClock("2026-12-24T10:00:00Z"), () => {})({ code: "started" });

    expect(stderr.mock.calls).toEqual([
      ['{"code":"started","at":"2026-12-24T10:00:00.000Z","module":"steering"}\n'],
    ]);
  } finally {
    stderr.mockRestore();
  }
});

const sqliteError = (errcode: number) =>
  Object.assign(new Error("sqlite"), { code: "ERR_SQLITE_ERROR", errcode });
const fileError = (code: string) => Object.assign(new Error(code), { code });

const noSpace = fileError("ENOSPC");
const ioError = fileError("EIO");
test.each<[name: string, error: Error, failure?: Error]>([
  ["SQLITE_FULL", sqliteError(13)],
  ["SQLITE_IOERR", sqliteError(10)],
  ["SQLITE_IOERR_FSYNC", sqliteError(1034)],
  ["SQLITE_CORRUPT", sqliteError(11)],
  ["SQLITE_NOTADB", sqliteError(26)],
  ["SQLITE_READONLY", sqliteError(8)],
  ["SQLITE_CANTOPEN", sqliteError(14)],
  ["ENOSPC", noSpace],
  ["EDQUOT", fileError("EDQUOT")],
  ["EIO", ioError],
  ["EROFS", fileError("EROFS")],
  ["ENOSPC as the cause", new Error("could not keep it", { cause: noSpace }), noSpace],
  ["ENOSPC, and then closing fails", new SuppressedError(new Error("close"), noSpace), noSpace],
  ["EIO while closing", new SuppressedError(ioError, new Error("write")), ioError],
])("%s is a failure of the storage, told once", (_name, error, failure = error) => {
  const { lines, onStorageFailure, log } = memoryLog();
  log({ code: "failed", error });
  log({ code: "failed", error });

  expect(lines).toHaveLength(2);
  expect(onStorageFailure).toHaveBeenCalledExactlyOnceWith(failure);
});

test.each([
  ["a broken constraint", sqliteError(2067)],
  ["ENOENT", fileError("ENOENT")],
  ["EACCES", fileError("EACCES")],
  ["something that is not an error", "ENOSPC"],
])("%s is not a failure of the storage", (_name, error) => {
  const { lines, onStorageFailure, log } = memoryLog();
  log({ code: "failed", error });

  expect(lines).toHaveLength(1);
  expect(onStorageFailure).not.toHaveBeenCalled();
});

test("describe answers one line, up to 500 characters", () => {
  expect(describeError(new TypeError("no\n  access"))).toBe("TypeError: no access");
  expect(describeError("x".repeat(501))).toBe("x".repeat(500));
  // `String` throws with it.
  expect(describeError(Object.create(null))).toBe("an error without a text");
});
