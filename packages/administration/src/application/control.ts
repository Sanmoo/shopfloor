import type { OperatingCondition } from "../api/operating-condition.ts";
import { askToStop, isChange, isWithheld, startAt, type Control } from "../domain/control.ts";
import type { Controls } from "./ports.ts";

export function createControl(deps: {
  readonly controls: Controls;
  readonly mode: "controller" | "cli";
  readonly now: () => string;
}): {
  readonly operatingCondition: OperatingCondition;
  stopRequested(): void;
  recover(): Promise<void>;
} {
  const { controls, mode, now } = deps;

  const change = (next: (current: Control) => Control) =>
    controls.update((current) => {
      const aggregate = next(current);
      const records = isChange(current, aggregate) ? [{ kind: "change" } as const] : [];
      return { aggregate, answer: { kind: "done" }, records };
    });

  return {
    operatingCondition: {
      async check({ act }) {
        // With the CLI there is no Controller, and what the records say is of one that ended.
        const isStopped = mode === "controller" && isWithheld(act, controls.find().stop);
        return { kind: isStopped ? "withheld" : "allowed" };
      },
    },
    stopRequested() {
      change(askToStop);
    },
    async recover() {
      change((current) => startAt(current, now()));
    },
  };
}
