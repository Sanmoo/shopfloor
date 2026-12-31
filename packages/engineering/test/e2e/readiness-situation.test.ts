import {
  readinessSituationContractTests,
  readinessSituationStandIn,
  sampleReadiness,
} from "../../api-test/readiness-situation.ts";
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
  };
});

readinessSituationContractTests("real", async (t) => {
  const { register, restart, damageChange } = await engineeringFor(t);
  await register(w1);
  await register(w2, "43");
  return {
    open: async () => (await restart()).readinessSituation,
    unit: w1,
    other: w2,
    damage: async (unit) => void damageChange(unit),
  };
});
