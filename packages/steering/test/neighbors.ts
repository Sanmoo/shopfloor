import { runControlStandIn } from "@factory/execution/api-test/run-control";
import { runReserveStandIn } from "@factory/execution/api-test/run-reserve";
import { runSituationStandIn } from "@factory/execution/api-test/run-situation";
import { runUnitsStandIn } from "@factory/execution/api-test/run-units";
import { stopActsStandIn } from "@factory/execution/api-test/stop-acts";
import { workRunsStandIn } from "@factory/execution/api-test/work-runs";
import { changeActsStandIn } from "@factory/engineering/api-test/change-acts";
import {
  changeSituationStandIn,
  sampleChange,
} from "@factory/engineering/api-test/change-situation";
import { pullRequestActsStandIn } from "@factory/engineering/api-test/pull-request-acts";
import { preservationRiskStandIn } from "@factory/engineering/api-test/preservation-risk";
import { pullRequestIntegrationStandIn } from "@factory/engineering/api-test/pull-request-integration";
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

const nothingYet = sampleChange({
  versions: [],
  publishedVersion: null,
  pullRequest: null,
  points: [],
  readAt: null,
});

/** What is registered is known in the other subjects of Engineering too: without a pull request, and with nothing kept. */
function engineeringStandIn() {
  const workUnits = workUnitsStandIn();
  const changeSituation = changeSituationStandIn();
  const readinessSituation = readinessSituationStandIn();
  const pullRequestIntegration = pullRequestIntegrationStandIn();
  const register = workUnits.register.bind(workUnits);
  workUnits.register = async (request) => {
    const answer = await register(request);
    const { unit } = request;
    if (answer.kind === "registered" && !pullRequestIntegration.kept.has(unit)) {
      const integration = { kind: "no-pull-request" } as const;
      pullRequestIntegration.kept.set(unit, integration);
      if (!changeSituation.kept.has(unit)) changeSituation.kept.set(unit, nothingYet);
      const comment = { state: "none", cause: null } as const;
      if (!readinessSituation.kept.has(unit))
        readinessSituation.kept.set(unit, { state: "none", integration, comment });
    }
    return answer;
  };
  const preservationRisk = preservationRiskStandIn();
  const pullRequestActs = pullRequestActsStandIn();
  const end = workUnits.end.bind(workUnits);
  workUnits.end = async (request) => {
    const answer = await end(request);
    pullRequestActs.ended.add(request.unit);
    return answer;
  };
  return {
    workUnits,
    changeActs: changeActsStandIn(),
    changeSituation,
    readinessSituation,
    pullRequestIntegration,
    preservationRisk,
    pullRequestActs,
  };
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
    engineering: engineeringStandIn(),
  };
}
