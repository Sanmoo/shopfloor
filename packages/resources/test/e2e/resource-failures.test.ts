import { vi } from "vitest";
import {
  failureOf,
  resourceFailuresContractTests,
  resourceFailuresStandIn,
} from "../../api-test/resource-failures.ts";
import { damage, owner, requested } from "./resources.ts";

resourceFailuresContractTests("stand-in", async () => {
  const failures = resourceFailuresStandIn();
  return {
    failures,
    async fail() {
      failures.kept = { failures: [failureOf("S1")], unreadable: [] };
      return "S1";
    },
    advance: async () => void (failures.kept = { failures: [], unreadable: [] }),
    async damage() {
      const unreadable = [
        { what: "a Sandbox", id: "S1" },
        { what: "a Imagem", id: "m1" },
        { what: "a Concessão", id: "g1" },
      ];
      failures.kept = { failures: [], unreadable };
      return { sandbox: "S1", image: "m1", grant: "g1" };
    },
  };
});

resourceFailuresContractTests("real", async (t) => {
  const place = await requested(t);
  const { module, clock, neighbors, records, logged } = place;
  const { execution } = neighbors.resourceChanges;
  const resource = String(records.read.one("SELECT id FROM resources")!["id"]);
  await module.accessGrants.grant({ id: "g1", owner, items: [], restrictions: [] });
  return {
    failures: module.resourceFailures,
    async fail() {
      vi.spyOn(execution, "changed").mockRejectedValueOnce(new Error("broken"));
      await clock.advance(0);
      return resource;
    },
    async advance() {
      await clock.advance(1000);
      logged.length = 0;
    },
    async damage() {
      for (const table of ["resources", "images", "grants"] as const) damage(t, place, table);
      return { sandbox: resource, image: "m1", grant: "g1" };
    },
  };
});
