import {
  advanceAuthorizationContractTests,
  advanceAuthorizationStandIn,
} from "../../api-test/advance-authorization.ts";

advanceAuthorizationContractTests("stand-in", async () => {
  const authorization = advanceAuthorizationStandIn();
  const current = { unit: "u1", run: "r1" };
  const answers = (answer: { kind: "yes" } | { kind: "inconclusive" }) =>
    authorization.units.set("u1", { run: "r1", answer });
  answers({ kind: "yes" });
  return {
    open: async () => authorization,
    current,
    withdraw: async () => {
      const reason = { code: "ticket-withdrawn", text: "o Ticket não autoriza mais este Trabalho" };
      authorization.units.set("u1", { run: "r1", answer: { kind: "no", reason } });
    },
    doubt: async () => void answers({ kind: "inconclusive" }),
    isolate: () => undefined,
  };
});
