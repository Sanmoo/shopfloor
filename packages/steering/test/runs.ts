import type { Findings } from "../src/domain/work/evaluation.ts";
import type { Over } from "../src/domain/work/run.ts";
import { runEnded } from "../src/domain/work/events.ts";
import { born, type Work } from "../src/domain/work/work.ts";

const limits = { minutes: 240, costMicroUsd: 30_000_000 };
/** A Work that was just born, for who does not care of what. */
export const newWork = (ticket: string, cycle = 1, sequence = 1) =>
  born(
    ticket,
    { cycle, sequence, base: "main", request: "0".repeat(64), limits },
    "2026-12-26T10:00:00.000Z",
  );

/** What a run is asked for with. The allocation is its own. */
export const asked = (run: string) => ({
  run,
  allocation: `allocation of ${run}`,
  ...limits,
});

export const spent = { seconds: 5400, costMicroUsd: 3_200_000, unknownMessages: 1 };
export const over: Over = { outcome: "ended", spent };
/** The run is over, and it said what became of the work of its agent. */
export const finished = (work: Work, run = "r1"): Work =>
  runEnded(work, { run, number: 9 }, over, {});

/** What the other modules say when nothing happened yet. */
export const nothingFound: Findings = {
  change: null,
  integration: null,
  run: null,
  risks: [],
  undetermined: null,
};
/** The first version is in the pull request. */
export const published: Findings = {
  ...nothingFound,
  change: {
    versions: [{ number: 1, tip: "3".repeat(40) }],
    publishedVersion: 1,
    pullRequest: { number: 7, url: "https://github.com/acme/a/pull/7" },
  },
  integration: "open",
};
