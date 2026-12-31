import { advanceAuthorizationContractTests } from "@factory/execution/api-test/advance-authorization";
import { runningFor } from "./running.ts";

advanceAuthorizationContractTests("real", async (t) => {
  const { issues, requestOf, restart, pass, doubt, isolate } = await runningFor(t, 41);
  const issue = issues[0]!;
  return {
    open: async () => (await restart()).advanceAuthorization,
    current: requestOf(issue),
    async withdraw() {
      issue.labels = [];
      await pass();
    },
    doubt,
    isolate,
  };
});
