import { isDue } from "../trouble.ts";
import type { Debt } from "./debts.ts";
import { failing } from "./start.ts";
import { knownRun, owing, paid, type Work, withRun } from "./work.ts";

/** Whether it waits for a slot, whatever the hour is: nobody uses the last one, and Resources was told to end it. */
export const isContesting = ({ seeks, start, runs, debts, failed }: Work): boolean =>
  seeks !== null &&
  start === null &&
  runs.every(({ allocation }) => allocation === null) &&
  debts.queue.every(({ kind }) => kind !== "end-allocation") &&
  failed?.retryAt !== null;

/** Also that no step that failed makes it wait now. */
export const mayAskSlot = (work: Work, now: string): boolean => {
  const { failed } = work;
  return (
    isContesting(work) &&
    (!failed?.retryAt || isDue({ retryAt: failed.retryAt }, now, failed.since))
  );
};

/** Recorded before it is asked for. `id`: never used before. */
export const askingSlot = (work: Work, id: string): Work => ({
  ...work,
  slot: { id, refusal: null },
});

/** What Resources answers about the slot that was asked for. `id`: of the allocation of this Work that is in the way. */
export type SlotAnswer =
  | { readonly kind: "granted" | "ending" | "ended" | "conflict" | "unknown" }
  | { readonly kind: "unavailable"; readonly reason: { readonly code: string } }
  | { readonly kind: "owner-active" | "owner-ending"; readonly id: string };

const refused = (work: Work, refusal: string): Work =>
  work.slot!.refusal === refusal ? work : { ...work, slot: { ...work.slot!, refusal } };

function granted(work: Work, allocation: string, newId: () => string): Work {
  const next = { ...work, slot: null };
  const { currentRun } = work;
  if (currentRun === null)
    return { ...next, start: { run: newId(), allocation, request: null, isRefused: false } };
  const { run } = currentRun;
  // From here on the run may have it, and only Execution says whether it does.
  const known = knownRun(work, run);
  const offered = withRun(next, { ...known, allocation });
  return owing(offered, {
    to: "execution",
    kind: "environment",
    run,
    need: known.need!,
    allocation,
  });
}

/** `work` itself when it changes nothing, as when the Work gave up `id` in the meantime: whoever did it said so to Resources too. */
export function slotAnswered(
  work: Work,
  id: string,
  answer: SlotAnswer,
  { newId, now }: { readonly newId: () => string; readonly now: string },
): Work {
  if (work.slot?.id !== id) return work;
  switch (answer.kind) {
    case "granted":
      return granted(work, id, newId);
    case "unavailable":
      return refused(work, answer.reason.code);
    case "owner-ending":
      return refused(work, answer.kind);
    case "owner-active": {
      const isInUse = work.runs.some(({ allocation }) => allocation === answer.id);
      const waiting = refused(work, "owner-ending");
      // Nobody here knows it, and so nobody else would end it.
      return isInUse
        ? waiting
        : owing(waiting, { to: "resources", kind: "end-allocation", allocation: answer.id });
    }
    case "ending":
    case "ended":
      return { ...work, slot: null };
    case "conflict":
      // It is of somebody else: there is nothing to give back.
      return failing({ ...work, slot: null }, "slot", { kind: answer.kind }, now);
    case "unknown":
      return work;
  }
}

/** Execution answered whether the run has the allocation that it was offered. The need is over in both cases: the run says another one. */
export function environmentAnswered(
  work: Work,
  due: Debt & { readonly kind: "environment" },
  isTaken: boolean,
): Work {
  const rest = paid(work, due);
  // The run is over, and its end says what becomes of the allocation.
  if (rest === work) return work;
  const known = knownRun(rest, due.run);
  const need = known.need === due.need ? null : known.need;
  if (isTaken) return withRun(rest, { ...known, need });
  const { allocation } = due;
  const without = withRun(rest, { ...known, need, allocation: null });
  return owing(without, { to: "resources", kind: "end-allocation", allocation });
}
