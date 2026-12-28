import { providerUsageContractTests, providerUsageStandIn } from "../../api-test/provider-usage.ts";
import { administrationFor } from "./administration.ts";

providerUsageContractTests("stand-in", async () => {
  const providerUsage = providerUsageStandIn();
  return {
    controller(credentials, windows) {
      providerUsage.usage = { kind: "counted", credentials, windows };
      return providerUsage;
    },
    cli(windows) {
      providerUsage.usage = { kind: "windows-only", windows };
      return providerUsage;
    },
  };
});

providerUsageContractTests("real", async (t) => {
  const { provider, module, restart } = await administrationFor(t);
  const controller = module().providerUsage;
  const { providerUsage: cli } = await restart("cli");
  return {
    controller(credentials, windows) {
      provider.usage = {
        // How many calls there were is not for the team yet.
        modules: [
          {
            module: "steering",
            lastCycleMilliseconds: 1200,
            hourlyCeiling: 500,
            aboveCeiling: false,
            calls: [],
          },
        ],
        credentials: credentials.map((credential) => ({ ...credential, appCalls: 3 })),
        windows,
      };
      return controller;
    },
    cli(windows) {
      provider.windows = windows;
      return cli;
    },
  };
});
