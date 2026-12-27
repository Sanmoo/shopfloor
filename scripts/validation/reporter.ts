import type { TestEvent } from "node:test/reporters";
import { format } from "node:util";

/** What one test left. `skip`, `todo` and `expectFailure` come as Node gives them: only their absence is "no". */
export type TestLine = {
  /** The file that the entry point received, even when a common file declares the test. */
  readonly file: string;
  /** With the names of the groups around it. Empty when it is the file itself that failed. */
  readonly name: string;
  readonly result: "pass" | "fail";
  readonly skip?: string | boolean | undefined;
  readonly todo?: string | boolean | undefined;
  readonly expectFailure?: unknown;
  readonly error?: string | undefined;
};

/** What the tests did not run in one file: the lines, and the ones where a branch or a function begins. */
export type FileCoverage = { readonly path: string; readonly uncovered: readonly number[] };

type Outcome = Extract<TestEvent, { type: "test:pass" | "test:fail" }>;

/** Writes one JSON text per line: a `TestLine` for each test and, at the end, a list of `FileCoverage`. */
export default async function* reporter(source: AsyncIterable<TestEvent>): AsyncGenerator<string> {
  const path: string[] = [];
  for await (const event of source) {
    if (event.type === "test:start") {
      path.splice(event.data.nesting, Infinity, event.data.name);
    } else if (event.type === "test:pass" || event.type === "test:fail") {
      const line = lineOf(event, path.slice(0, event.data.nesting + 1));
      if (line) yield `${JSON.stringify(line)}\n`;
    } else if (event.type === "test:coverage") {
      yield `${JSON.stringify(event.data.summary.files.map(coverageOf))}\n`;
    } else if (event.type === "test:diagnostic") {
      // An error after the end of its test has no test left to fail: Node only tells it here.
      if (event.data.message.startsWith("Error: ")) console.error(event.data.message);
    }
  }
}

type Measured = Extract<TestEvent, { type: "test:coverage" }>["data"]["summary"]["files"][number];

function coverageOf({ path, lines, branches, functions }: Measured): FileCoverage {
  // Node leaves out of `lines`, but not of the others, what a comment excuses.
  const counted = new Set(lines.map(({ line }) => line));
  const missed = [...lines, ...branches, ...functions].filter(({ count }) => count === 0);
  const uncovered = new Set(missed.map(({ line }) => line).filter((line) => counted.has(line)));
  return { path, uncovered: [...uncovered].toSorted((one, other) => one - other) };
}

function lineOf({ type, data }: Outcome, path: readonly string[]): TestLine | null {
  const error = type === "test:fail" ? data.details.error : null;
  const { skip, todo } = data;
  // A group speaks only for itself: when it has a mark, since it may have no test inside, or failed alone.
  const marked = [skip, todo].some((mark) => mark !== undefined);
  if (data.details.type === "suite" && !marked && !failedAlone(error)) return null;
  const [file = "", ...names] = path;
  return {
    file,
    name: names.join(" > "),
    result: error ? "fail" : "pass",
    skip,
    todo,
    // The types of Node do not know this field yet.
    expectFailure: "expectFailure" in data ? data.expectFailure : undefined,
    error: error ? format("%s", error.cause ?? error) : undefined,
  };
}

function failedAlone(error: Error | null): boolean {
  return error !== null && !("failureType" in error && error.failureType === "subtestsFailed");
}
