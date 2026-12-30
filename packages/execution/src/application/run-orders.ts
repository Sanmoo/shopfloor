import type { OperatingCondition } from "@factory/administration/api/operating-condition";
import type { RunControl } from "../api/run-control.ts";
import type { RunReserve } from "../api/run-reserve.ts";
import type { RunUnits } from "../api/run-units.ts";
import {
  isNewerLevel,
  isNewerReserve,
  isStricter,
  reserveProblem,
  type LevelOrder,
  type ReserveOrder,
} from "../domain/orders.ts";
import type { RunRepository, TechnicalRecords } from "./ports.ts";

export function createRunOrders({
  runs,
  records,
  operatingCondition,
}: {
  readonly runs: RunRepository;
  readonly records: TechnicalRecords;
  readonly operatingCondition: OperatingCondition;
}): {
  readonly runControl: RunControl;
  readonly runReserve: RunReserve;
  readonly runUnits: RunUnits;
} {
  const isWithheld = async () =>
    (await operatingCondition.check({ act: "accept" })).kind === "withheld";

  // The order of a run that did not start yet waits for its start.
  const levelOf = (run: string) => runs.find(run)?.level ?? records.earlyLevel(run);
  function keepLevel(run: string, level: LevelOrder) {
    if (runs.find(run)) runs.update(run, (current) => ({ ...current, level }));
    else records.keepEarlyLevel(run, level);
  }
  const reserveOf = (run: string) => runs.find(run)?.reserve ?? records.earlyReserve(run);
  function keepReserve(run: string, reserve: ReserveOrder) {
    if (runs.find(run)) runs.update(run, (current) => ({ ...current, reserve }));
    else records.keepEarlyReserve(run, reserve);
  }

  // Each order reads again after the question: another order, or the start, may have come in the meantime.
  return {
    runControl: {
      async setLevel({ run, version, level }) {
        const isNewer = () => isNewerLevel(version, levelOf(run));
        if (isNewer() && !isStricter(level, levelOf(run)) && (await isWithheld()))
          return { kind: "withheld" };
        if (!isNewer()) return { kind: "not-newer" };
        keepLevel(run, { version, level });
        return { kind: "set" };
      },
    },
    runReserve: {
      async set({ run, version, minutes, costMicroUsd }) {
        const reason = reserveProblem({ minutes, costMicroUsd });
        if (reason !== undefined) return { kind: "invalid", reason };
        const isNewer = () => isNewerReserve(version, reserveOf(run));
        if (isNewer() && (await isWithheld())) return { kind: "withheld" };
        if (!isNewer()) return { kind: "not-newer" };
        keepReserve(run, { version, minutes, costMicroUsd });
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
