import { runControlStandIn } from "@factory/execution/api-test/run-control";
import { runReserveStandIn } from "@factory/execution/api-test/run-reserve";
import { runSituationStandIn } from "@factory/execution/api-test/run-situation";
import { runUnitsStandIn } from "@factory/execution/api-test/run-units";
import { stopActsStandIn } from "@factory/execution/api-test/stop-acts";
import { workRunsStandIn } from "@factory/execution/api-test/work-runs";
import { changeSituationStandIn } from "@factory/engineering/api-test/change-situation";
import { readinessSituationStandIn } from "@factory/engineering/api-test/readiness-situation";
import { workUnitsStandIn } from "@factory/engineering/api-test/work-units";
import type { Definition } from "@factory/definition/api/types";
import { slotsStandIn } from "@factory/resources/api-test/slots";

/** They keep a version of the Definition too. */
export function keepIn(
  { execution, engineering }: ReturnType<typeof neighbors>,
  { version, processes, targets }: Definition,
): void {
  const names = { processes: Object.keys(processes), targets: Object.keys(targets) };
  execution.workRuns.define(version, names);
  engineering.workUnits.define(version, targets);
}

/** Who hears of a Work, as `createSteering` receives them. The ones of Execution know the same runs. */
export function neighbors() {
  const runControl = runControlStandIn();
  const runReserve = runReserveStandIn();
  return {
    resources: { slots: slotsStandIn(1) },
    execution: {
      workRuns: workRunsStandIn(runControl.levels, runReserve.reserves),
      runControl,
      runReserve,
      stopActs: stopActsStandIn(),
      runUnits: runUnitsStandIn(),
      runSituation: runSituationStandIn(),
    },
    engineering: {
      workUnits: workUnitsStandIn(),
      changeSituation: changeSituationStandIn(),
      readinessSituation: readinessSituationStandIn(),
    },
  };
}
