import type { InstallationControl } from "../api/installation-control.ts";
import type { OperatingCondition } from "../api/operating-condition.ts";
import { askToStop, isChange, isWithheld, startAt, type Control } from "../domain/control.ts";
import type { Answer, Controls, Receipt, TechnicalRecord, TechnicalRecords } from "./ports.ts";

type StopAnswer = Awaited<ReturnType<InstallationControl["stop"]>>;

export function createControl(deps: {
  readonly controls: Controls;
  readonly records: TechnicalRecords;
  readonly mode: "controller" | "cli";
  readonly now: () => string;
  /** The loop has something new to do. */
  readonly wake: () => void;
}): {
  readonly operatingCondition: OperatingCondition;
  readonly installationControl: Pick<InstallationControl, "stop">;
  stopRequested(): void;
  recover(): Promise<void>;
} {
  const { controls, records, mode, now, wake } = deps;

  function update<A extends Answer>(
    next: (current: Control) => Control,
    answer: A,
    receipt?: Receipt,
  ) {
    const decide = (current: Control) => {
      const aggregate = next(current);
      // What failed in a stop does not delay the next one.
      const technical: TechnicalRecord[] = isChange(current, aggregate)
        ? [{ kind: "change" }, { kind: "forget", object: "stop" }]
        : [];
      return { aggregate, answer, records: technical };
    };
    const given = controls.update(decide, receipt);
    wake();
    return given;
  }

  function stop(receipt?: Receipt): StopAnswer {
    // Nothing else is recorded between this reading and the transaction, which adds one.
    const change = records.lastChange() + 1;
    const at = now();
    return update((current) => askToStop(current, change, at), { kind: "stopping" }, receipt);
  }

  return {
    operatingCondition: {
      async check({ act }) {
        // With the CLI there is no Controller, and what the records say is of one that ended.
        const isStopped = mode === "controller" && isWithheld(act, controls.find().stop);
        return { kind: isStopped ? "withheld" : "allowed" };
      },
    },
    installationControl: {
      async stop({ command: { id, author } }) {
        const receipt = { id, at: now(), author, act: "stop", input: {} };
        // A command that was already answered gets the same answer from any of the three.
        if (Number.parseInt(id, 10) < controls.find().epoch) {
          return records.keep<StopAnswer>(receipt, { kind: "stale-epoch" });
        }
        if (mode === "cli") return records.keep<StopAnswer>(receipt, { kind: "not-running" });
        return stop(receipt);
      },
    },
    stopRequested() {
      stop();
    },
    async recover() {
      const at = now();
      update((current) => startAt(current, at), { kind: "started" });
    },
  };
}
