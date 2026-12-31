import type { Database } from "@factory/shared/sqlite";
import { expect } from "vitest";
import type { Execution } from "../../src/module.ts";

type Document = {
  readonly request: { readonly unit: string };
  readonly outcome: string | null;
  readonly owed: readonly unknown[];
  readonly invocations: readonly { readonly endedAt: string | null }[];
};
const parsed = (document: unknown): Document | undefined => {
  try {
    return JSON.parse(String(document)) as Document;
  } catch {
    return undefined;
  }
};

/**
 * Asks everything that others may ask about each run, whatever the test did to it, and checks that no answer contradicts another one, nor the
 * record. Gives back all of them.
 */
export async function consistentAnswers(
  { runSituation, runHistory, executionFailures, safeStop, recordsClosure }: Execution,
  { read }: Database,
): Promise<readonly unknown[]> {
  const rows = read
    .all("SELECT * FROM runs")
    .map(({ document, ...columns }) => ({ columns, known: parsed(document) }));
  const failures = await executionFailures.list();
  const closure = await recordsClosure.check();
  const answers: unknown[] = [failures, closure, await safeStop.check()];
  const isUnsettled = ({ is_final, owes_event }: (typeof rows)[number]["columns"]) =>
    is_final === 0 || owes_event === 1;
  expect(closure.kind === "nothing-pending").toBe(!rows.some((each) => isUnsettled(each.columns)));

  for (const { columns, known } of rows) {
    const [run, unit] = [String(columns["id"]), String(columns["unit"])];
    const now = await runSituation.read({ run });
    const history = await runHistory.read({ unit });
    const recorded = history.kind === "read" && history.runs.find((each) => each.run === run);
    answers.push(now, history);
    expect(failures.unreadable.some((each) => each.run === run)).toBe(known === undefined);
    if (!known) {
      expect([now, recorded]).toEqual([{ kind: "unreadable" }, { run, unreadable: true }]);
      continue;
    }
    expect(columns).toEqual({
      id: run,
      unit: known.request.unit,
      is_final: known.outcome === null ? 0 : 1,
      owes_event: known.owed.length > 0 ? 1 : 0,
      has_open_invocation: known.invocations.some(({ endedAt }) => endedAt === null) ? 1 : 0,
    });
    if (now.kind !== "known") throw new Error(`${run} is ${now.kind}`);
    const statesOf = (each: readonly { readonly step: string; readonly state: string }[]) =>
      each.map(({ step, state }) => `${step} ${state}`);
    // Nobody waits without a reason.
    expect(now.occurrences.filter((each) => each.state === "waiting" && !each.delay)).toEqual([]);
    expect(recorded).toMatchObject({ state: now.state, spent: now.spent });
    expect(recorded && !recorded.unreadable && statesOf(recorded.occurrences)).toEqual(
      statesOf(now.occurrences),
    );
  }
  return answers;
}
