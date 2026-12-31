import { ticketReadingContractTests, ticketReadingStandIn } from "../../api-test/ticket-reading.ts";

ticketReadingContractTests("stand-in", async () => {
  const reading = ticketReadingStandIn();
  return {
    open: async () => reading,
    activity: { unit: "u1", run: "r1", position: "0", attempt: 1 },
    write: async (text) => {
      reading.items.set("#7", text);
      return "#7";
    },
    silence: async () => void (reading.isSilent = true),
    pass: async () => undefined,
    spent: async () => reading.answers.size,
  };
});
