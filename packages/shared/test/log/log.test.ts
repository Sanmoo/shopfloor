import { expect, test, vi } from "vitest";
import { controlledClock } from "../../src/controlled-clock/index.ts";
import { createLog, describe as describeError } from "../../src/log/index.ts";

const token = "gh" + "p_" + "x".repeat(36);

function memoryLog() {
  const lines: string[] = [];
  const onStorageFailure = vi.fn<() => void>();
  const clock = controlledClock("2026-12-24T10:00:00.000Z");
  const log = createLog("steering", clock, onStorageFailure, (line) => lines.push(line));
  return { lines, onStorageFailure, log };
}

test("one JSON line, with at, module and code, and no credential in a field", () => {
  const { lines, log } = memoryLog();
  log({ code: "started", note: `uses ${token}`, nested: { list: [token] }, count: 1 });

  expect(lines).toHaveLength(1);
  expect(JSON.parse(lines[0]!)).toEqual({
    at: "2026-12-24T10:00:00.000Z",
    module: "steering",
    code: "started",
    note: "uses [secret]",
    nested: { list: ["[secret]"] },
    count: 1,
  });
});

test("an error goes in the same line, with its stack and cause, and no credential", () => {
  const { lines, log } = memoryLog();
  const cause = new Error(`refused ${token}`);
  log({ code: "failed", error: new Error(`could not push with ${token}`, { cause }) });

  expect(lines).toHaveLength(1);
  expect(lines[0]).not.toContain("\n");
  const { error } = JSON.parse(lines[0]!) as { error: string };
  expect(error).toContain("Error: could not push with [secret]\n    at ");
  expect(error).toContain("[cause]: Error: refused [secret]\n");
  expect(error).not.toContain(token);
});

test.each([
  ["sk" + "-", "\n"],
  ["sk" + "-", "\t"],
  ["sk" + "-ant-", "\n"],
  ["sk" + "-ant-", "\t"],
])("%s after %j, in a field of the error, is masked", (beginning, separator) => {
  const { lines, log } = memoryLog();
  const key = beginning + "x".repeat(40);
  const stderr = `denied${separator}${key}`;
  log({ code: "failed", error: Object.assign(new Error("git"), { stderr }) });

  expect(lines[0]).toContain("denied");
  expect(lines[0]).not.toContain(key);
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

test.each([
  ["SQLITE_FULL", sqliteError(13)],
  ["SQLITE_IOERR", sqliteError(10)],
  ["SQLITE_IOERR_FSYNC", sqliteError(1034)],
  ["SQLITE_CORRUPT", sqliteError(11)],
  ["SQLITE_NOTADB", sqliteError(26)],
  ["SQLITE_READONLY", sqliteError(8)],
  ["SQLITE_CANTOPEN", sqliteError(14)],
  ["ENOSPC", fileError("ENOSPC")],
  ["EDQUOT", fileError("EDQUOT")],
  ["EIO", fileError("EIO")],
  ["EROFS", fileError("EROFS")],
  ["ENOSPC as the cause", new Error("could not keep it", { cause: fileError("ENOSPC") })],
  ["ENOSPC, and then closing fails", new SuppressedError(new Error("close"), fileError("ENOSPC"))],
  ["EIO while closing", new SuppressedError(fileError("EIO"), new Error("write"))],
])("%s is a failure of the storage, told once", (_name, error) => {
  const { lines, onStorageFailure, log } = memoryLog();
  log({ code: "failed", error });
  log({ code: "failed", error });

  expect(lines).toHaveLength(2);
  expect(onStorageFailure).toHaveBeenCalledTimes(1);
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

test("describe answers one line, up to 500 characters, without credentials", () => {
  expect(describeError(new TypeError(`no\n  access with ${token}`))).toBe(
    "TypeError: no access with [secret]",
  );
  expect(describeError("x".repeat(501))).toBe("x".repeat(500));
  // `String` throws with it.
  expect(describeError(Object.create(null))).toBe("an error without a text");
});
