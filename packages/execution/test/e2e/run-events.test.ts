import { runEventsContractTests, runEventsStandIn } from "../../api-test/run-events.ts";

runEventsContractTests("stand-in", async () => {
  const events = runEventsStandIn();
  let run = "r1";
  return {
    open: async () => events,
    stop: async () => undefined,
    run: { unit: "u1", run: "r1", allocation: "a1" },
    next: async () => (run = "r2"),
    known: async () => events.known(run),
    owed: async () => events.received,
  };
});
