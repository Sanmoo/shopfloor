import type { OperatingCondition } from "@factory/administration/api/operating-condition";
import type { RunControl } from "../api/run-control.ts";
import type { RunReserve } from "../api/run-reserve.ts";
import type { RunUnits } from "../api/run-units.ts";
import { isNewerLevel, isNewerReserve, isStricter, reserveProblem } from "../domain/orders.ts";
import type { TechnicalRecords } from "./ports.ts";

export function createRunOrders({
  records,
  operatingCondition,
}: {
  readonly records: TechnicalRecords;
  readonly operatingCondition: OperatingCondition;
}): {
  readonly runControl: RunControl;
  readonly runReserve: RunReserve;
  readonly runUnits: RunUnits;
} {
  const isWithheld = async () =>
    (await operatingCondition.check({ act: "accept" })).kind === "withheld";

  // Each order reads again after the question: another order may have come in the meantime.
  return {
    runControl: {
      async setLevel({ run, version, level }) {
        const isNewer = () => isNewerLevel(version, records.earlyLevel(run));
        if (isNewer() && !isStricter(level, records.earlyLevel(run)) && (await isWithheld()))
          return { kind: "withheld" };
        if (!isNewer()) return { kind: "not-newer" };
        records.keepEarlyLevel(run, { version, level });
        return { kind: "set" };
      },
    },
    runReserve: {
      async set({ run, version, minutes, costMicroUsd }) {
        const reason = reserveProblem({ minutes, costMicroUsd });
        if (reason !== undefined) return { kind: "invalid", reason };
        const isNewer = () => isNewerReserve(version, records.earlyReserve(run));
        if (isNewer() && (await isWithheld())) return { kind: "withheld" };
        if (!isNewer()) return { kind: "not-newer" };
        records.keepEarlyReserve(run, { version, minutes, costMicroUsd });
        return { kind: "set" };
      },
    },
    runUnits: {
      async end({ unit, endedAt }) {
        records.endUnit(unit, endedAt);
        return { kind: "recorded" };
      },
    },
  };
}
