import { resourceActsContractTests, resourceActsStandIn } from "../../api-test/resource-acts.ts";
import { offered, s1 } from "./resources.ts";

resourceActsContractTests("stand-in", async () => {
  const acts = resourceActsStandIn();
  acts.resources.set("S1", "open");
  let isStopped = false;
  let readings = 0;
  return {
    async open(mode) {
      isStopped = mode === "cli";
      return acts;
    },
    resource: "S1",
    async settle() {
      if (!isStopped) readings += acts.asked.splice(0).length;
    },
    readings: () => readings,
    sendings: () => 3,
    end: async () => void acts.resources.set("S1", "over"),
    restore: () => void (acts.epoch += 1),
  };
});

const minute = 60_000;
resourceActsContractTests("real", async (t) => {
  const { module, clock, world, neighbors, open, resource } = await offered(t);
  world.end = "refused";
  await module.slots.end(s1);
  // The third one leaves at 10:40, and the next look is at 11:10.
  await clock.advance(45 * minute);
  return {
    open: async (mode) => (await open(mode)).resourceActs,
    resource,
    settle: () => clock.advance(0),
    readings: () => world.readings.length,
    sendings: () => world.ends.length,
    async end() {
      world.instances.get("i-1")!.state = "deleted";
      await clock.advance(30 * minute);
    },
    restore: () => neighbors.epoch.advance(),
  };
});
