import { changeToolsContractTests, changeToolsStandIn } from "../../api-test/change-tools.ts";

changeToolsContractTests("stand-in", async () => {
  const tools = changeToolsStandIn();
  return {
    open: async () => tools,
    activity: { unit: "u1", run: "r1", position: "0", attempt: 1 },
    sandbox: "sb1",
    commit: async () => void (tools.commits += 1),
    silence: async () => void (tools.isSilent = true),
    pass: async () => undefined,
    saved: async () => tools.saved,
  };
});
