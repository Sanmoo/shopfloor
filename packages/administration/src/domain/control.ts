import type { Act } from "../api/operating-condition.ts";

/** `confirmed`: every module did its part, and the process is about to end. */
type Stop = "running" | "stopping" | "confirmed";

/** What is of the whole Installation, and not of its Configuration. `startedAt`: when a Controller started for the last time. null: never. */
export type Control = {
  readonly stop: Stop;
  readonly startedAt: string | null;
  readonly epoch: number;
};

/** Repeated, changes nothing, also after the stop is confirmed. */
export function askToStop(control: Control): Control {
  return control.stop === "running" ? { ...control, stop: "stopping" } : control;
}

/** The Controller starts: what was left of a stop is over. */
export function startAt(control: Control, now: string): Control {
  return { ...control, stop: "running", startedAt: now };
}

/** Whether the other modules have to read again. */
export function isChange(before: Control, after: Control): boolean {
  return before.stop !== after.stop;
}

const withheldByStop: Readonly<Record<Act, boolean>> = {
  observe: true,
  accept: true,
  finish: true,
  start: true,
  effect: true,
  notify: true,
  cease: false,
  preserve: false,
  reconcile: true,
  clean: true,
  "apply-definition": true,
};

export function isWithheld(act: Act, stop: Stop): boolean {
  return stop !== "running" && withheldByStop[act];
}
