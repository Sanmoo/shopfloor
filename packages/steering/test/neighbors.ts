import { runControlStandIn } from "@factory/execution/api-test/run-control";
import { runReserveStandIn } from "@factory/execution/api-test/run-reserve";
import { runUnitsStandIn } from "@factory/execution/api-test/run-units";
import { stopActsStandIn } from "@factory/execution/api-test/stop-acts";
import { workUnitsStandIn } from "@factory/engineering/api-test/work-units";
import { slotsStandIn } from "@factory/resources/api-test/slots";

/** Who hears of a Work, as `createSteering` receives them. */
export const neighbors = () => ({
  resources: { slots: slotsStandIn(1) },
  execution: {
    runControl: runControlStandIn(),
    runReserve: runReserveStandIn(),
    stopActs: stopActsStandIn(),
    runUnits: runUnitsStandIn(),
  },
  engineering: { workUnits: workUnitsStandIn() },
});
