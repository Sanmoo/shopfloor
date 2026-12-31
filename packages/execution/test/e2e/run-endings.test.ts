import { runEndingsContractTests, runEndingsStandIn } from "../../api-test/run-endings.ts";

runEndingsContractTests("stand-in", async () => {
  const endings = runEndingsStandIn();
  return {
    open: async () => endings,
    stop: async () => undefined,
    run: { unit: "u1", run: "r1", allocation: "a1" },
    openEpisode: async () => "e1",
    isOver: async () => endings.received.length > 0,
    atRisk: async () =>
      endings.received.flatMap((each) =>
        each.kind === "ended" && each.retained ? [each.retained] : [],
      ),
    consequences: async () => endings.received,
  };
});
