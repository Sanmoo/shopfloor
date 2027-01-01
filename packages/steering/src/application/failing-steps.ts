import type { WorkStep } from "../api/work-situation.ts";
import { isContesting } from "../domain/work/contest.ts";
import { receivers } from "../domain/work/debts.ts";
import {
  brokenStep,
  type FailingStep,
  stepOf,
  stepOfStart,
  stepsShown,
} from "../domain/work/situation.ts";
import { dueTo, keyOf, type Work } from "../domain/work/work.ts";
import { contestObject, debtsTo, ofStart, ofWork } from "./objects.ts";

/** What the work loop says of one operation that broke, and that it tries again. */
export type Broken = {
  readonly object: string;
  readonly operation: string;
  readonly times: number;
  readonly firstAt: string;
  readonly nextAt: string;
};

/** The ones of these operations that break. */
const brokenAmong = (
  named: readonly (readonly [object: string, operation: string, step: WorkStep])[],
  all: readonly Broken[],
): readonly FailingStep[] =>
  named.flatMap(([object, operation, step]) => {
    const broken = all.find((each) => each.object === object && each.operation === operation);
    return broken ? brokenStep(step, broken) : [];
  });

/** What keeps a run from beginning. One that asks for a slot stops all of them: nobody else is asked about until it is known who got it. */
export const brokenOnTheWay = (
  unit: string,
  work: Work,
  all: readonly Broken[],
): readonly FailingStep[] =>
  brokenAmong(
    [
      [`${ofWork}${unit}`, "evaluate", "read-change"],
      ...(isContesting(work) ? [[contestObject, "choose", "slot"] as const] : []),
      ...(work.start
        ? [[`${ofStart}${work.start.run}`, "advance", stepOfStart(work)] as const]
        : []),
    ],
    all,
  );

const brokenDebts = (unit: string, work: Work, all: readonly Broken[]): readonly FailingStep[] =>
  brokenAmong(
    receivers.flatMap((receiver) => {
      const due = dueTo(work, receiver);
      const step = due && stepOf(due);
      return step ? [[debtsTo(unit, receiver), `pay ${keyOf(due)}`, step] as const] : [];
    }),
    all,
  );

/** What others answered a Work instead of doing their part, and what breaks in the work loop on the way to them. */
export const failingSteps = (
  unit: string,
  work: Work,
  all: readonly Broken[],
  now: string,
): readonly FailingStep[] => [
  ...stepsShown(work, now),
  ...brokenDebts(unit, work, all),
  ...brokenOnTheWay(unit, work, all),
];
