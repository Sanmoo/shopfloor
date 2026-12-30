import type { Stop } from "../../src/api/types.ts";
import { advance, type Advance, type AdvanceFunction } from "../../src/domain/advance.ts";
import type { Decision, Process } from "../../src/domain/process.ts";
import type { Occurrence, Run } from "../../src/domain/run.ts";

const nothingYet: Advance = { due: [], decisions: [], end: null, withoutValue: null };
const has = ({ causes }: Stop, code: string) => causes.some((cause) => cause.code === code);
const written = ({ position, case: chosen }: Decision) => `${position} ${chosen}`;

/** What only one of the two has, and what is recorded more than once. */
function differences(
  calculated: readonly string[],
  recorded: readonly string[],
  what: { readonly missing: string; readonly extra: string },
): string[] {
  return [
    ...calculated
      .filter((each) => !recorded.includes(each))
      .map((each) => `${each} ${what.missing}`),
    ...recorded.filter((each) => !calculated.includes(each)).map((each) => `${each} ${what.extra}`),
    ...recorded
      .filter((each, index) => recorded.indexOf(each) !== index)
      .map((each) => `${each} is recorded twice`),
  ];
}

/**
 * Calculates again, from the results alone, where the run has to be, and compares. Each text is something that its record could not have.
 * `calculate`: another calculation, for the test of this function.
 */
export function verify(
  process: Process,
  { occurrences, decisions, end, stops }: Run,
  calculate: AdvanceFunction = advance,
): readonly string[] {
  const accepted = occurrences.filter(({ result }) => result !== null);
  // Every condition is evaluated again: a recorded decision would be followed, and never found wrong.
  const from = (known: readonly Occurrence[]) =>
    calculate(process, "implement", {
      results: new Map(known.map(({ position, result }) => [position, result!])),
      decisions: new Map(),
    });
  const isDue = ({ due }: Advance, position: string) =>
    due.some((each) => each.position === position);

  // Nobody read its process yet.
  const isUnread =
    occurrences.length === 0 &&
    end === null &&
    stops.some((stop) => has(stop, "process-unreadable"));
  const next = isUnread ? nothingYet : from(accepted);
  const stopped = stops.filter((stop) => has(stop, "condition-without-value"));

  return [
    ...differences(
      next.due.map(({ position }) => position),
      occurrences.filter(({ result }) => result === null).map(({ position }) => position),
      { missing: "is due, and is not recorded", extra: "is recorded, and is not due" },
    ),
    ...differences(next.decisions.map(written), decisions.map(written), {
      missing: "is the decision, and is not recorded",
      extra: "is recorded, and is not the decision",
    }),
    ...differences(next.end ? [next.end.position] : [], end ? [end.position] : [], {
      missing: "is the end, and is not recorded",
      extra: "is recorded, and is not the end",
    }),
    ...differences(
      next.withoutValue === null ? [] : [next.withoutValue],
      stopped.map(({ position }) => String(position)),
      { missing: "has no value, and no stop", extra: "has a stop, and does not lack a value" },
    ),
    ...accepted
      .filter((one) => !isDue(from(accepted.filter((other) => other !== one)), one.position))
      .map(({ position }) => `${position} has a result, and is not of the path`),
  ];
}
