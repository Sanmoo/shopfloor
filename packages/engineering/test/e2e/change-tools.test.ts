import { changeToolsContractTests } from "@factory/execution/api-test/change-tools";
import { git } from "../git.ts";
import { w1 } from "./engineering.ts";
import { activity, working } from "./working.ts";

changeToolsContractTests("real", async (t) => {
  const { module, restart, commit, sandboxOperation, clock, folderOf, start } = await working(t);
  let commits = 0;
  return {
    async open() {
      (await restart()).start();
      return module().changeTools;
    },
    activity,
    sandbox: "S1",
    commit: async () => {
      await commit(`c${(commits += 1)}`);
    },
    silence: async () => sandboxOperation.disconnect("S1"),
    pass: async (seconds) => await clock.advance(seconds * 1000),
    saved: async () => {
      const list = ["rev-list", "--count", `--glob=refs/units/${w1}/*`, `^${start}`];
      return Number(await git(folderOf(777), list));
    },
  };
});
