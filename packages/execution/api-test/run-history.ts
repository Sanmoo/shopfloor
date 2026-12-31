import { contractTests } from "@factory/shared/contract-tests";
import { assert } from "vitest";
import type { RecordedRun, RunHistory } from "../src/api/run-history.ts";

const definition = "acme/definitions@4f1c2a9d0b6e8f7a3c5d1e2f4a6b8c0d2e4f6a8b";
const nothing = { seconds: 0, costMicroUsd: 0, unknownMessages: 0 };

/** Three runs of one unit, in the order of their starts, and not of their identities. One that got to its end, after a first attempt that failed; one that is damaged; and one that goes on. */
export const sampleHistory: readonly RecordedRun[] = [
  {
    run: "9b3e0c4d-0000-4000-8000-0000000000a1",
    unreadable: false,
    definition,
    process: "standard",
    entry: "implement",
    state: "concluded",
    startedAt: "2026-12-30T10:00:00.000Z",
    finishedAt: "2026-12-30T11:02:00.000Z",
    spent: { seconds: 1800, costMicroUsd: 3_200_000, unknownMessages: 1 },
    occurrences: [
      {
        step: "build",
        state: "done",
        spent: { seconds: 1800, costMicroUsd: 3_200_000, unknownMessages: 1 },
        result: { title: "Soma dois números", body: "Closes #41", alerts: ["Falta o changelog."] },
        acceptedAt: "2026-12-30T11:00:00.000Z",
        attempts: [
          {
            number: 1,
            invocations: [
              {
                invocation: "5a1e0c4d-0000-4000-8000-0000000000b0",
                model: "claude-opus-5-5",
                turns: [],
                end: "not-started",
                calls: [],
                session: { session: null, code: "session-missing" },
                delegations: [],
              },
              {
                invocation: "5a1e0c4d-0000-4000-8000-0000000000b1",
                model: "claude-opus-5-5",
                turns: [{ from: "2026-12-30T10:05:00.000Z", to: "2026-12-30T10:06:00.000Z" }],
                end: "provider-failed",
                calls: [{ tool: "read", count: 1 }],
                // The next agent could not go on with it, and began another one.
                session: {
                  session: "019438a1-0000-7000-8000-0000000000c0",
                  code: "session-missing",
                },
                delegations: [],
              },
            ],
          },
          {
            number: 2,
            invocations: [
              {
                invocation: "5a1e0c4d-0000-4000-8000-0000000000b2",
                model: "claude-opus-5-5",
                turns: [
                  { from: "2026-12-30T10:10:00.000Z", to: "2026-12-30T10:30:00.000Z" },
                  { from: "2026-12-30T10:31:00.000Z", to: "2026-12-30T10:40:00.000Z" },
                ],
                end: "delivered",
                calls: [
                  { tool: "bash", count: 12 },
                  { tool: "edit", count: 4 },
                  { tool: "delegate", count: 2 },
                  { tool: "deliverResult", count: 2 },
                ],
                session: { session: "019438a1-0000-7000-8000-0000000000c1", code: null },
                delegations: [
                  {
                    agent: "spec-reviewer",
                    model: "claude-sonnet-5-6",
                    session: "019438a1-0000-7000-8000-0000000000d1",
                    from: "2026-12-30T10:20:00.000Z",
                    to: "2026-12-30T10:25:00.000Z",
                    outcome: "completed",
                  },
                  {
                    agent: "spec-reviewer",
                    model: null,
                    session: null,
                    from: "2026-12-30T10:26:00.000Z",
                    to: "2026-12-30T10:27:00.000Z",
                    outcome: "failed",
                  },
                ],
              },
            ],
          },
        ],
      },
      {
        step: "publish",
        state: "done",
        spent: nothing,
        result: {},
        acceptedAt: "2026-12-30T11:01:00.000Z",
        attempts: [{ number: 1, invocations: [] }],
      },
    ],
  },
  { run: "5a1e0c4d-0000-4000-8000-0000000000a2", unreadable: true },
  {
    run: "5a1e0c4d-0000-4000-8000-0000000000a3",
    unreadable: false,
    definition,
    process: "standard",
    entry: "implement",
    state: "open",
    startedAt: "2026-12-30T12:00:00.000Z",
    finishedAt: null,
    spent: { seconds: 600, costMicroUsd: 900_000, unknownMessages: 0 },
    occurrences: [
      {
        step: "build",
        state: "in-progress",
        spent: { seconds: 600, costMicroUsd: 900_000, unknownMessages: 0 },
        result: null,
        acceptedAt: null,
        attempts: [
          {
            number: 1,
            invocations: [
              {
                invocation: "5a1e0c4d-0000-4000-8000-0000000000b3",
                model: "claude-opus-5-5",
                turns: [{ from: "2026-12-30T12:05:00.000Z", to: "2026-12-30T12:14:00.000Z" }],
                end: "level",
                calls: [
                  { tool: "bash", count: 1 },
                  { tool: "delegate", count: 1 },
                ],
                session: {
                  session: "019438a1-0000-7000-8000-0000000000c3",
                  code: "session-altered",
                },
                delegations: [
                  {
                    agent: "spec-reviewer",
                    model: "claude-sonnet-5-6",
                    session: "019438a1-0000-7000-8000-0000000000d3",
                    from: "2026-12-30T12:10:00.000Z",
                    to: "2026-12-30T12:14:00.000Z",
                    outcome: "interrupted",
                  },
                ],
              },
              {
                invocation: "5a1e0c4d-0000-4000-8000-0000000000b4",
                model: "claude-opus-5-5",
                turns: [{ from: "2026-12-30T12:20:00.000Z", to: null }],
                end: null,
                calls: [
                  { tool: "bash", count: 2 },
                  { tool: "delegate", count: 1 },
                ],
                session: { session: null, code: null },
                delegations: [
                  {
                    agent: "spec-reviewer",
                    model: "claude-sonnet-5-6",
                    session: null,
                    from: "2026-12-30T12:21:00.000Z",
                    to: null,
                    outcome: null,
                  },
                ],
              },
            ],
          },
        ],
      },
    ],
  },
];

export type RunHistorySetup = {
  history: RunHistory;
  /** The unit `u1` has the runs of `sampleHistory`, and another one has one more. */
  begin: () => Promise<void>;
};

export const runHistoryContractTests = contractTests<RunHistory, RunHistorySetup>(
  "run-history",
  "provided",
  {
    read: {
      "unknown-unit": {
        "no run of it ever started": async ({ history, begin }) => {
          await begin();
          return await history.read({ unit: "u9" });
        },
      },
      read: {
        "every run of the unit, in order, with a damaged one between two good ones": async ({
          history,
          begin,
        }) => {
          await begin();
          const answer = await history.read({ unit: "u1" });
          assert(answer.kind === "read");
          assert.deepEqual(answer.runs, sampleHistory);
          return answer;
        },
      },
    },
  },
);

/** `kept`: the runs of each unit from now on. */
export function runHistoryStandIn(): RunHistory & {
  readonly kept: Map<string, readonly RecordedRun[]>;
} {
  const kept = new Map<string, readonly RecordedRun[]>();
  return {
    kept,
    async read({ unit }) {
      const runs = kept.get(unit);
      return runs ? { kind: "read", runs } : { kind: "unknown-unit" };
    },
  };
}
