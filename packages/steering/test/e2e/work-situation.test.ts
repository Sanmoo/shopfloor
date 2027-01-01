import { expect, test } from "vitest";
import {
  sampleUnit,
  sampleWork,
  sampleWorks,
  workMoments,
  workSituationContractTests,
  workSituationStandIn,
} from "../../api-test/work-situation.ts";
import { ended } from "../../src/domain/work/outcome.ts";
import { canceled } from "../../src/domain/work/work.ts";
import { today, workOf } from "./recording.ts";
import { worksFor } from "./work-moments.ts";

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

workSituationContractTests("real", async (t) => {
  const { open, facts, gather, module, damage } = await worksFor(t);
  return {
    open,
    reach: async (moment) => facts[moment](),
    gather: async () => gather(),
    async deliver() {
      await module().observedIntegration.integrated({ unit: sampleUnit, pullRequest: 7 });
    },
    damage: async (unit) => damage("works", unit),
  };
});

test("with 100 that are over, the active ones are listed without reading the others", async (t) => {
  const place = await worksFor(t);
  const { work, documents, gather, id } = place;
  gather();
  const over = ended(canceled(workOf(id, 1, 1), { code: "one", text: "one" }), today("05:00"));
  for (let index = 1; index <= 100; index += 1)
    work(`over ${index}`, { ...over, ticket: `github:1:${1000 + index}` });
  const { workSituation } = await place.restart();
  documents.length = 0;
  const { works } = await workSituation.list({ state: "active", limit: null });
  expect(works).toEqual(sampleWorks.active);
  const tickets = sampleWorks.active.map(({ ticket }) => ticket.id);
  const read = new Set([...sampleWorks.active.map(({ unit }) => unit), ...tickets]);
  expect(new Set(documents)).toEqual(read);
});
