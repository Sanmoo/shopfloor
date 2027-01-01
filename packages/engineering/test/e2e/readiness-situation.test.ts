import {
  readinessSituationContractTests,
  readinessSituationStandIn,
  sampleReadiness,
} from "../../api-test/readiness-situation.ts";
import { pullRequestsIn } from "../../src/adapters/records.ts";
import { newMerge } from "../../src/domain/merge.ts";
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
    merge: async (integration) =>
      void standIn.kept.set("u1", { ...none, state: "integrated", integration }),
  };
});

readinessSituationContractTests("real", async (t) => {
  const { register, restart, damageChange, database, clock } = await engineeringFor(t);
  await register(w1);
  await register(w2, "43");
  const pullRequests = pullRequestsIn(database, clock);
  const url = "https://github.com/acme/shop/pull/7";
  const linked = {
    number: 7,
    node: "PR_7",
    url,
    state: "open",
    readAt: null,
    merge: null,
  } as const;
  return {
    open: async () => (await restart()).readinessSituation,
    unit: w1,
    other: w2,
    damage: async (unit) => void damageChange(unit),
    // From the records. `publish-activity.test.ts` and `pull-request-integration.test.ts` prove how they come to be so.
    publish: async () => pullRequests.save(w1, { tip: "c1", linked }),
    async merge({ kind }) {
      const at = "2026-12-26T10:00:00.000Z";
      const landing = { commit: "m1", branch: "release/2.x", repository: "acme/shop" };
      const outcome = kind === "undetermined" ? null : kind;
      const merge = { ...newMerge(at), landing, outcome };
      pullRequests.save(w1, { tip: "c1", linked: { ...linked, state: "merged", merge } });
    },
  };
});
