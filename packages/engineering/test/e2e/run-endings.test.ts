import { runEndingsContractTests } from "@factory/execution/api-test/run-endings";
import { assert } from "vitest";
import { working } from "./working.ts";
import { w1 } from "./engineering.ts";

runEndingsContractTests("real", async (t) => {
  const place = await working(t);
  const { changeOf, commit, requestPreservation, preserve, sandboxOperation } = place;
  await commit("c1");
  await requestPreservation("1");
  let run = "r1";
  let sandbox = "S1";
  return {
    async open() {
      (await place.restart()).start();
      return place.module().runEndings;
    },
    stop: () => place.module().stop(),
    run: { unit: w1, run, allocation: "a1" },
    async next() {
      [run, sandbox] = ["r2", "S2"];
      assert.equal((await place.prepare({ run, sandbox })).kind, "ready");
      return run;
    },
    async openEpisode() {
      sandboxOperation.disconnect(sandbox);
      const answer = await preserve();
      assert(answer.kind === "not-preserved" && answer.risk.episode !== null, answer.kind);
      return answer.risk.episode;
    },
    isOver: async () => {
      const own = changeOf().occurrences.filter((each) => each.run === run);
      return own.every(({ isOpen }) => !isOpen);
    },
    atRisk: async () => changeOf().episodes.filter((each) => each.sandbox === sandbox),
    consequences: async () => [changeOf().loose, changeOf().episodes],
  };
});
