import { observedIntegrationContractTests } from "@factory/engineering/api-test/observed-integration";
import { runEndingsContractTests } from "@factory/execution/api-test/run-endings";
import { runEventsContractTests } from "@factory/execution/api-test/run-events";
import type { Stop } from "@factory/execution/api/types";
import type { TestContext } from "vitest";
import { ended } from "../../src/domain/work/outcome.ts";
import { canceled, knownRun, runAsked, runOver } from "../../src/domain/work/work.ts";
import { asked, finished, newWork, over } from "../runs.ts";
import { steeringFor } from "./steering.ts";

const unit = "00000001-0000-4000-8000-000000000000";

/** The real module, with a Work that has a run. The loop is stopped: what is owed stays there to be seen. */
async function hearingFor(t: TestContext) {
  const { works, restart, operatingCondition } = await steeringFor(t);
  works.create(unit, runAsked(newWork("github:1:41"), asked("r1")));
  let run = "r1";
  const work = () => {
    const found = works.find(unit);
    if (found === undefined || found === "damaged") throw new Error("the Work cannot be read");
    return found;
  };
  /** Another run is the current one. */
  function follow() {
    run = "r2";
    works.update(unit, (current) => runAsked(runOver(current, "r1", over), asked(run)));
    return run;
  }
  return {
    works,
    unit,
    work,
    /** The one that goes on. */
    known: () => knownRun(work(), run),
    isOver: () => work().currentRun?.run !== run,
    owedTo: (receiver: "resources" | "ticket") =>
      work().debts.queue.filter(({ to }) => to === receiver),
    follow,
    open: async () => {
      operatingCondition.isStopping = false;
      return await restart();
    },
    stop: async () => {
      operatingCondition.isStopping = true;
    },
    run: { unit, run, allocation: asked(run).allocation },
  };
}

runEventsContractTests("real", async (t) => {
  const { open, stop, run, follow, known, owedTo } = await hearingFor(t);
  return {
    open: async () => (await open()).runEvents,
    stop,
    run,
    next: async () => follow(),
    known: async () => ({
      // The records keep the stop as it came.
      stops: known().stops.map((each) => each.stop as Stop),
      need: known().need,
      released: owedTo("resources").flatMap((debt) =>
        debt.kind === "end-allocation" ? debt.allocation : [],
      ),
    }),
    owed: async () => owedTo("ticket"),
  };
});

runEndingsContractTests("real", async (t) => {
  const { open, stop, run, follow, known, isOver, work } = await hearingFor(t);
  return {
    open: async () => (await open()).runEndings,
    stop,
    run,
    next: async () => follow(),
    // Who opens it is Engineering.
    openEpisode: async () => "e1",
    isOver: async () => isOver(),
    atRisk: async () => [known().ending?.retained ?? []].flat(),
    consequences: async () => work().debts.queue,
  };
});

observedIntegrationContractTests("real", async (t) => {
  const { open, works, unit, work } = await hearingFor(t);
  let changes = 0;
  return {
    open: async () => {
      const { observedIntegration } = await open();
      const recording =
        <Fact>(tell: (fact: Fact) => Promise<{ readonly kind: "recorded" }>) =>
        async (fact: Fact) => {
          const before = JSON.stringify(work());
          const answer = await tell(fact);
          if (JSON.stringify(work()) !== before) changes += 1;
          return answer;
        };
      return {
        integrated: recording((fact) => observedIntegration.integrated(fact)),
        integratedElsewhere: recording((fact) => observedIntegration.integratedElsewhere(fact)),
      };
    },
    pullRequest: { unit, pullRequest: 7 },
    cancel: async () => {
      const cause = { code: "one", text: "one" };
      works.update(unit, (current) =>
        ended(canceled(finished(current), cause), "2026-12-26T10:00:00.000Z"),
      );
    },
    // As it is recorded now, once for each time that anything in the Work changed: also a second debt would be seen.
    recorded: () => {
      const { integration } = work();
      if (integration === "undetermined") throw new Error("nobody said that");
      return integration === null
        ? []
        : Array.from({ length: changes }, () => ({ unit, ...integration }));
    },
  };
});
