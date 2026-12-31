import { runEndingsContractTests, runEndingsStandIn } from "../../api-test/run-endings.ts";

runEndingsContractTests("stand-in", async () => {
  const endings = runEndingsStandIn();
  let run = "r1";
  return {
    open: async () => endings,
    stop: async () => undefined,
    run: { unit: "u1", run: "r1", allocation: "a1" },
    next: async () => (run = "r2"),
    openEpisode: async () => "e1",
    isOver: async () => endings.received.some((each) => each.run === run),
    atRisk: async () =>
      endings.received.flatMap((each) =>
        each.kind === "ended" && each.retained ? [each.retained] : [],
      ),
    consequences: async () => endings.received,
  };
});
