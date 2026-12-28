import { safeStopContractTests, safeStopStandIn } from "../../api-test/safe-stop.ts";

safeStopContractTests("stand-in", async () => {
  const safeStop = safeStopStandIn();
  const items = [{ subject: "Sandbox S3", cause: "não terminou", action: "espere" }];
  return {
    open: async () => safeStop,
    begin: async () => void (safeStop.answer = { kind: "pending", items }),
    end: async () => void (safeStop.answer = { kind: "confirmed" }),
    cannotRead: async () =>
      void (safeStop.answer = { kind: "inconclusive", reason: "o registro não pode ser lido" }),
  };
});
