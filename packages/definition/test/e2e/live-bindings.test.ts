import { liveBindingsContractTests, liveBindingsStandIn } from "../../api-test/live-bindings.ts";

liveBindingsContractTests("stand-in", async () => {
  const live = liveBindingsStandIn();
  let units = 0;
  return {
    open: async () => live,
    versions: [
      `acme/factory-definition@${"1".repeat(40)}`,
      `acme/factory-definition@${"2".repeat(40)}`,
    ],
    async bind(version) {
      units += 1;
      const use = `acme/app#41 (w${units})`;
      live.bind(use, version);
      return use;
    },
    wait: async () => {},
    interrupt: async () => {},
    end: async (use) => live.end(use),
  };
});
