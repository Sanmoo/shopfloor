import { describe, expect, test } from "vitest";
import { finalOf, finish, outcomeOf } from "../../src/domain/finishing.ts";
import type { Run } from "../../src/domain/run.ts";
import { invocation, occurrence, resultWith, sandbox } from "../invocation.ts";
import { started } from "../started.ts";

const at = "2026-12-30T10:05:00.000Z";
const over = invocation({
  end: { at, cause: "delivered" },
  goneAt: at,
  endedAt: at,
  commands: "stopped",
});
const alerts = [{ kind: "alerts", alerts: ["Look."] }] as const;
/** The process got to its end, and nothing is in use. */
const run: Run = {
  ...started,
  allocation: null,
  occurrences: [
    occurrence({
      result: resultWith(true),
      spent: { seconds: 90, costMicroUsd: 20_000, unknownMessages: 1 },
    }),
    occurrence({
      position: "2",
      spent: { seconds: 10, costMicroUsd: 1, unknownMessages: 0 },
    }),
  ],
  invocations: [over],
  end: { position: "3", outcome: "complete", show: alerts },
};
const spent = { seconds: 100, costMicroUsd: 20_001, unknownMessages: 1 };
const ended = { version: 1, level: "ended" } as const;
const interrupted = { version: 1, level: "interrupted" } as const;

test.each<[string, Partial<Run>, Run["outcome"]]>([
  ["the end of the process", {}, "concluded"],
  ["the end of the process, interrupted", { level: interrupted }, "concluded"],
  ["the end of the process, and the requester asked for the end", { level: ended }, "ended"],
  ["the requester asked for the end", { level: ended, end: null }, "ended"],
  [
    "it waits for an answer that nobody has",
    {
      level: ended,
      end: null,
      occurrences: [occurrence({ waiting: { kind: "publication", since: at } })],
    },
    "ended",
  ],
  [
    "the commands were given up, and the sandbox was left",
    { level: ended, invocations: [{ ...over, commands: "abandoned" }] },
    "ended",
  ],
  ["it goes on", { end: null }, null],
  ["it is interrupted", { level: interrupted, end: null }, null],
  ["it holds a slot", { allocation: "a1" }, null],
  ["it holds a sandbox", { level: ended, sandbox: sandbox() }, null],
  [
    "nobody proved that the agent ended",
    { level: ended, invocations: [{ ...over, endedAt: null }] },
    null,
  ],
  [
    "a command of an agent may still run",
    { level: ended, invocations: [over, { ...over, id: "i2", commands: "unproven" }] },
    null,
  ],
])("%s", (_name, change, outcome) => {
  expect(outcomeOf({ ...run, ...change })).toBe(outcome);
});

describe("its end is told with all that it spent", () => {
  const owedTo = ["steering", "engineering"];
  test("concluded, with what the process shows", () => {
    const finished = finish(run, "concluded", at);
    expect(finished.outcome).toBe("concluded");
    expect(finished.owed).toEqual([
      {
        number: 1,
        at,
        owedTo,
        kind: "concluded",
        spent,
        end: { outcome: "complete", show: alerts },
      },
    ]);
  });

  test("ended, with the work that stays in its sandbox", () => {
    const retained = { allocation: "a1", episode: null, cause: { code: "a", text: "b" } };
    expect(finish({ ...run, retained }, "ended", at).owed).toEqual([
      { number: 1, at, owedTo, kind: "ended", spent, retained },
    ]);
    expect(finish(run, "ended", at).owed).toMatchObject([{ retained: null }]);
  });

  test("the same, for everything that comes too late", () => {
    expect(finalOf(run)).toBeNull();
    for (const outcome of ["concluded", "ended"] as const)
      expect(finalOf(finish(run, outcome, at))).toEqual({ kind: "final", outcome, spent });
  });
});
