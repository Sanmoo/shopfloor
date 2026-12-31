import { runEventsContractTests, runEventsStandIn } from "../../api-test/run-events.ts";

runEventsContractTests("stand-in", async () => {
  const events = runEventsStandIn();
  return {
    open: async () => events,
    stop: async () => undefined,
    run: { unit: "u1", run: "r1", allocation: "a1" },
    known: async () => events.known("r1"),
    owed: async () => events.received,
  };
});
