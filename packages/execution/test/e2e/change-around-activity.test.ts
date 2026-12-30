import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  changeAroundActivityContractTests,
  changeAroundActivityStandIn,
} from "../../api-test/change-around-activity.ts";

changeAroundActivityContractTests("stand-in", async (t) => {
  const change = changeAroundActivityStandIn();
  return {
    open: async () => change,
    commit: async (files) => {
      const commit = `c${change.commits.size + 1}`;
      change.commits.set(commit, files);
      return { unit: "u1", repository: "acme/shop", commit };
    },
    folder: async () => {
      const folder = await mkdtemp(join(tmpdir(), "code-"));
      t.onTestFinished(() => rm(folder, { recursive: true }));
      return folder;
    },
    cannotRead: async () => void (change.readable = false),
  };
});
