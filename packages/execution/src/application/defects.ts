import { requireEnd } from "../domain/cessation.ts";
import { type FailedOperation, type Moment, stopForDefect } from "../domain/stops.ts";
import { changeAndHalt } from "./halt.ts";
import type { RunRepository, Supervisors } from "./ports.ts";
import { openOccurrences } from "./work.ts";

/** The operations of the loop that stop the activity when they fail again and again, by what the team knows them for. */
export const operationNames = {
  "run-activity": "work",
  "accept-result": "accept",
  "native-activity": "ask",
} as const satisfies Readonly<Record<FailedOperation, string>>;

/** Told by the loop when it gives up an operation, and again each time that a start tries it once and it fails. */
export const createDefects =
  ({
    runs,
    supervisors,
    moment,
    wake,
  }: {
    readonly runs: RunRepository;
    readonly supervisors: Supervisors;
    readonly moment: () => Moment;
    /** The loop has something new to do. */
    readonly wake: () => void;
  }) =>
  async (failure: {
    readonly object: string;
    readonly operation: string;
    readonly times: number;
  }): Promise<void> => {
    const { object, times } = failure;
    const [operation] = (Object.keys(operationNames) as FailedOperation[]).filter(
      (name) => operationNames[name] === failure.operation,
    );
    const found = openOccurrences(runs).find((each) => each.object === object);
    if (operation === undefined || !found) return;
    const { position } = found.occurrence;
    // An agent may still be there, waiting for the judgement of what it delivered: nobody is going to answer it.
    changeAndHalt({ runs, supervisors }, found.id, (run) => {
      const { now, newId } = moment();
      const end = { at: now, cause: "internal-failure" } as const;
      const ceasing = requireEnd(run, end, (each) => each.position === position);
      return stopForDefect(ceasing, position, { operation, times }, { now, newId });
    });
    wake();
  };
