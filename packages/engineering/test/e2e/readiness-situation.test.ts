import {
  readinessSituationContractTests,
  readinessSituationStandIn,
  sampleReadiness,
} from "../../api-test/readiness-situation.ts";
import { pullRequestsIn } from "../../src/adapters/records.ts";
import { engineeringFor, w1, w2 } from "./engineering.ts";

readinessSituationContractTests("stand-in", async () => {
  const standIn = readinessSituationStandIn();
  const none = sampleReadiness({
    state: "none",
    integration: { kind: "no-pull-request" },
    comment: { state: "none", cause: null },
  });
  standIn.kept.set("u1", none).set("u2", none);
  return {
    open: async () => standIn,
    unit: "u1",
    other: "u2",
    damage: async (unit) => void standIn.kept.set(unit, "unreadable"),
    publish: async () =>
      void standIn.kept.set("u1", { ...none, state: "open", integration: { kind: "open" } }),
  };
});

readinessSituationContractTests("real", async (t) => {
  const { register, restart, damageChange, database, clock } = await engineeringFor(t);
  await register(w1);
  await register(w2, "43");
  return {
    open: async () => (await restart()).readinessSituation,
    unit: w1,
    other: w2,
    damage: async (unit) => void damageChange(unit),
    // From the records, and `publish-activity.test.ts` proves how they come to be so.
    async publish() {
      const url = "https://github.com/acme/shop/pull/7";
      const linked = { number: 7, node: "PR_7", url, state: "open", readAt: null } as const;
      pullRequestsIn(database, clock).save(w1, { tip: "c1", linked });
    },
  };
});
