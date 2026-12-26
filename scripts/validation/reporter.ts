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

/** What the whole file took. */
export type FileTime = { readonly file: string; readonly milliseconds: number };

type Outcome = Extract<TestEvent, { type: "test:pass" | "test:fail" }>;

/** Writes one JSON text per line. */
export default async function* reporter(source: AsyncIterable<TestEvent>): AsyncGenerator<string> {
  const path: string[] = [];
  for await (const event of source) {
    if (event.type === "test:start") {
      path.splice(event.data.nesting, Infinity, event.data.name);
    } else if (event.type === "test:pass" || event.type === "test:fail") {
      const line = lineOf(event, path.slice(0, event.data.nesting + 1));
      if (line) yield `${JSON.stringify(line)}\n`;
      // The entry point gives each file a group of its own, at the top.
      if (event.data.nesting === 0) {
        const { name: file, details } = event.data;
        const time: FileTime = { file, milliseconds: details.duration_ms };
        yield `${JSON.stringify(time)}\n`;
      }
    } else if (event.type === "test:diagnostic") {
      // An error after the end of its test has no test left to fail: Node only tells it here.
      if (event.data.message.startsWith("Error: ")) console.error(event.data.message);
    }
  }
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
