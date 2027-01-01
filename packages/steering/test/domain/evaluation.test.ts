import { describe, expect, test } from "vitest";
import { isRunDue } from "../../src/domain/work/due.ts";
import { evaluated, type Findings, unread } from "../../src/domain/work/evaluation.ts";
import { environmentNeeded, runEnded } from "../../src/domain/work/events.ts";
import {
  canceled,
  controlled,
  interrupted,
  resumed,
  runAsked,
  runOver,
  type Work,
} from "../../src/domain/work/work.ts";
import { mergeSeen } from "../../src/domain/work/outcome.ts";
import { asked, newWork, nothingFound, over, published, spent } from "../runs.ts";

const now = "2026-12-26T10:00:00.000Z";
const later = "2026-12-26T10:01:00.000Z";
const cause = { code: "one", text: "one" };
const look = (work: Work, findings: Findings, at = now) =>
  evaluated(work, findings, { notices: [], now: at });

const fresh = newWork("github:1:7");
const running = runAsked(fresh, asked("r1"));
const head = { run: "r1", number: 1 };
const concluded = (outcome: "complete" | "needsIntervention") =>
  runEnded(running, head, { outcome: "concluded", spent }, { end: { outcome, show: [] } });
const ended = runEnded(running, head, over, {});
/** `setLevel` answered that it is over, and its last event did not come. */
const unheard = runOver(running, "r1", { outcome: "concluded", spent });

const change = published.change!;
const run = { spent, occurrences: [], stops: [], native: [{ answer: "done" }] };
const refused = { ...run, native: [{ answer: "refused" }] };
const changes = {
  "Engineering does not have the unit": nothingFound,
  "there is no version": {
    ...nothingFound,
    change: { versions: [], publishedVersion: null, pullRequest: null },
    integration: "no-pull-request",
  },
  "the version was not published": {
    ...nothingFound,
    change: { ...change, publishedVersion: null, pullRequest: null },
    integration: "no-pull-request",
  },
  "the branch is there, and the pull request is not": {
    ...published,
    change: { ...change, pullRequest: null },
    integration: "no-pull-request",
  },
  "the pull request has another version": {
    ...published,
    change: { ...change, versions: [...change!.versions, { number: 2, tip: "4".repeat(40) }] },
  },
  "the version is in the pull request": published,
  "the pull request was closed": { ...published, integration: "closed" },
} as const satisfies Readonly<Record<string, Findings>>;
type Found = keyof typeof changes;
const all = Object.keys(changes) as Found[];
const isThere = (found: Found) => changes[found].change?.pullRequest && !found.includes("another");
const missing = all.filter((found) => !isThere(found));

/** Which run is due, and with what in Engineering the Work would wait for ever. */
const table: readonly (readonly [
  string,
  Work,
  Findings["run"],
  isDue: boolean,
  silent: readonly Found[],
])[] = [
  ["nothing began", fresh, null, true, []],
  ["the run did not begin yet", running, null, false, []],
  ["the run goes on", running, refused, false, []],
  ["the run goes on, and published", running, run, false, []],
  ["the run ended, and nobody knows of it", ended, null, true, []],
  ["the run ended, and did not publish", ended, refused, true, []],
  ["the run ended, and had published", ended, run, false, missing],
  ["the run concluded", concluded("complete"), null, false, missing],
  ["the run concluded, and only its outcome is known", unheard, null, false, missing],
  ["the run concluded, and asks for a person", concluded("needsIntervention"), null, false, all],
];
const cases = table.flatMap(([name, work, read, isDue, silent]) =>
  all.map((found) => ({
    name: `${name}; ${found}`,
    work,
    findings: { ...changes[found], run: read },
    isDue,
    isSilent: silent.includes(found),
  })),
);

describe.for(cases)("$name", ({ work, findings, isDue, isSilent }) => {
  const decided = (next: Work) => [isRunDue(next), next.silentSince !== null, next.seeks];

  test("what is due, and whether anybody has to know", () => {
    const next = look(work, findings);
    expect(decided(next)).toEqual([isDue, isSilent, isDue ? "run" : null]);
    // The same facts, later: nothing else is decided.
    expect(look(next, findings, later)).toEqual(next);
  });

  test("nothing begins while something holds it, and nobody is told", () => {
    const unknown = { withdrawal: null, deliveredElsewhere: null, isKnown: false };
    const closed = { ...unknown, withdrawal: { ...cause, code: "ticket-closed" }, isKnown: true };
    for (const held of [
      interrupted(work, now),
      controlled(work, unknown, now),
      controlled(work, closed, now),
    ])
      expect(decided(look(held, findings))).toEqual([isDue, false, null]);
  });

  test("nothing begins, and nobody is told, once it was merged, wherever it went, or is being canceled", () => {
    for (const integration of ["undetermined", "integrated", "integrated-elsewhere"] as const) {
      const next = look(work, { ...findings, integration });
      expect(decided(next)).toEqual([false, false, null]);
      expect(next.integration).toBe("undetermined");
      expect(next.isAttended).toBe(look(work, findings).isAttended);
      const told = mergeSeen(work, { pullRequest: 7, branch: null }, now);
      expect(look(told, { ...findings, integration }).integration).toBe(told.integration);
      expect(decided(look(told, findings))).toEqual([false, false, null]);
    }
    const ending = canceled(work, cause);
    expect(decided(look(ending, findings))).toEqual([false, false, null]);
    // Who ends it has to know that it may have been delivered.
    const mayBeDelivered = look(ending, { ...findings, integration: "integrated" });
    expect(mayBeDelivered).toMatchObject({ integration: "undetermined", restrictions: [] });
  });

  test("nothing begins while nobody knows whether it was merged, and who has to know is told", () => {
    const next = look(work, { ...findings, integration: "inconclusive" });
    expect(decided(next)).toEqual([isDue, isSilent, null]);
    expect(next.integration).toBeNull();
  });
});

test("who asks for a person is the last run, and not one before it", () => {
  const again = runEnded(
    runAsked(ended, asked("r2")),
    { run: "r2", number: 1 },
    { outcome: "concluded", spent },
    { end: { outcome: "needsIntervention", show: [] } },
  );
  expect(look(again, published).silentSince).toBe(now);
});

test("a run that goes on asks for no environment while nobody knows whether it was merged", () => {
  const needing = environmentNeeded(running, head, "need-1");
  expect(look(needing, published).seeks).toBe("environment");
  expect(look(needing, { ...published, integration: "inconclusive" }).seeks).toBeNull();
});

test("what was asked for stays attended, whatever is read later", () => {
  const attended = look(running, { ...published, run });
  expect(look(attended, { ...published, run: refused }).isAttended).toBe(true);
  expect(isRunDue(look(runOver(attended, "r1", over), nothingFound))).toBe(false);
  // Without the look that would have seen it, the end is the same.
  const missed = look(ended, { ...published, run });
  expect(isRunDue(missed)).toBe(false);
});

test("who has to be told is told once, also while something holds the Work, and again only if it happens again", () => {
  const first = look(concluded("complete"), nothingFound);
  expect(first.silentSince).toBe(now);
  const held = look(interrupted(first, later), nothingFound, later);
  expect(held.silentSince).toBe(now);
  expect(look(resumed(held), nothingFound, later).silentSince).toBe(now);
  const solved = look(first, published, later);
  expect(solved.silentSince).toBeNull();
  expect(look(solved, nothingFound, later).silentSince).toBe(later);
});

test("with a damaged record nothing is decided, and nothing begins, until it can be read", () => {
  const before = look(fresh, nothingFound);
  expect(before.seeks).toBe("run");
  const next = unread(before, now);
  expect(next).toEqual({ ...before, seeks: null, unreadSince: now });
  expect(unread(next, later)).toEqual(next);
  expect(look(next, nothingFound, later)).toEqual(before);
  // Who was told is not told again because of it.
  expect(unread(look(concluded("complete"), nothingFound), later).silentSince).toBe(now);
});
