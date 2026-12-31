import { workAuthorizationContractTests } from "@factory/engineering/api-test/work-authorization";
import { canceled, runAsked, runOver } from "../../src/domain/work/work.ts";
import { asked, over } from "../runs.ts";
import { runningFor } from "./running.ts";

workAuthorizationContractTests("real", async (t) => {
  const place = await runningFor(t, 41);
  const { issues, requestOf, works, restart, pass, doubt, isolate } = place;
  const issue = issues[0]!;
  const current = requestOf(issue);
  const { unit } = current;
  const command = "w1 cancel";
  return {
    open: async () => (await restart()).workAuthorization,
    current,
    foreignTexts: [issue.title, issue.body, command],
    async cancel() {
      const cause = { code: "canceled-by-operator", text: `${command}: ${issue.title}` };
      works.update(unit, (work) => canceled(work, cause));
    },
    async replace() {
      works.update(unit, (work) => runAsked(runOver(work, current.run, over), asked("r2")));
      return { unit, run: "r2" };
    },
    doubt,
    settle: pass,
    isolate,
  };
});
