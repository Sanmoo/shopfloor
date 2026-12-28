import type { ControllerState } from "../api/installation-view.ts";
import type { Act } from "../api/operating-condition.ts";
import type { Waiting } from "../api/types.ts";

/** What is of the whole Installation, and not of its Configuration. */
export type Control = {
  /** `confirmed`: every module did its part, and the process is about to end. */
  readonly stop: "running" | "stopping" | "confirmed";
  /** The number of the change that began the stop, and when. null: nobody asked for one since the last start. */
  readonly stopChange: number | null;
  readonly stoppingAt: string | null;
  readonly confirmedAt: string | null;
  /** When a Controller started for the last time. null: never. */
  readonly startedAt: string | null;
  readonly epoch: number;
};

/** Repeated, changes nothing, also after the stop is confirmed. */
export function askToStop(control: Control, change: number, now: string): Control {
  return control.stop === "running"
    ? { ...control, stop: "stopping", stopChange: change, stoppingAt: now }
    : control;
}

export function confirmStop(control: Control, now: string): Control {
  return { ...control, stop: "confirmed", confirmedAt: now };
}

/** The Controller starts: what was left of a stop is over. */
export function startAt({ epoch }: Control, now: string): Control {
  return {
    stop: "running",
    stopChange: null,
    stoppingAt: null,
    confirmedAt: null,
    startedAt: now,
    epoch,
  };
}

/** What the team sees. With the CLI there is no Controller, and what the records say is of one that ended. */
export function stateOf(
  { stop, startedAt, stoppingAt, confirmedAt }: Control,
  mode: "controller" | "cli",
  waiting: readonly Waiting[],
): ControllerState {
  if (mode === "cli") {
    const end = stop === "confirmed" ? "confirmed" : "crash";
    return { state: "stopped", end: startedAt === null ? null : end, at: confirmedAt };
  }
  // The start records one instant, and the beginning of the stop the other.
  return stop === "running"
    ? { state: "running", since: startedAt! }
    : { state: "stopping", since: stoppingAt!, waiting };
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

export function isWithheld(act: Act, stop: Control["stop"]): boolean {
  return stop !== "running" && withheldByStop[act];
}
