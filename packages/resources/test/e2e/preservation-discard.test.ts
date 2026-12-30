import {
  preservationDiscardContractTests,
  preservationDiscardStandIn,
} from "../../api-test/preservation-discard.ts";
import { offered, owner } from "./resources.ts";

preservationDiscardContractTests("stand-in", async () => {
  const discards = preservationDiscardStandIn();
  const { unit } = owner;
  discards.episodes.set("e1", { unit, isOpen: true });
  let isUsed = true;
  return {
    open: async () => discards,
    owner,
    closeEpisode: async () => void discards.episodes.set("e1", { unit, isOpen: false }),
    openAnother: async () => void discards.episodes.set("e2", { unit, isOpen: true }),
    releaseUse: async () => void (isUsed = false),
    isRunning: async () => isUsed || discards.discarded.size === 0,
  };
});

preservationDiscardContractTests("real", async (t) => {
  const { world, clock, resource, open, ...place } = await offered(t);
  let { module } = place;
  await module.sandboxPreservation.openEpisode({ resource, episode: "e1" });
  return {
    open: async () => (module = await open()).preservationDiscard,
    owner,
    async closeEpisode() {
      await module.sandboxPreservation.closeEpisode({ resource, episode: "e1" });
    },
    async openAnother() {
      await module.sandboxPreservation.openEpisode({ resource, episode: "e2" });
    },
    async releaseUse() {
      await module.sandboxes.releaseUse({ resource });
    },
    async isRunning() {
      await clock.advance(0);
      return world.instances.get("i-1")!.state === "running";
    },
  };
});
