import {
  sampleUnit,
  sampleWork,
  sampleWorks,
  workMoments,
  workSituationContractTests,
  workSituationStandIn,
} from "../../api-test/work-situation.ts";

workSituationContractTests("stand-in", async () => {
  const situation = workSituationStandIn();
  const { kept, lists } = situation;
  const keep = (moment: keyof typeof workMoments) =>
    void kept.set(sampleUnit, sampleWork(workMoments[moment]));
  return {
    open: async () => situation,
    reach: async (moment) => keep(moment),
    gather: async () => void Object.assign(lists, sampleWorks),
    deliver: async () => keep("it was delivered"),
    async damage(unit) {
      kept.set(unit, "unreadable");
      lists.active = lists.active.map((work) =>
        work.unit === unit ? { unit, unreadable: true } : work,
      );
    },
  };
});
