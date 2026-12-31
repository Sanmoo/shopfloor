import { changeToolsContractTests } from "@factory/execution/api-test/change-tools";
import { expect, test } from "vitest";
import { git } from "../git.ts";
import { w1 } from "./engineering.ts";
import { activity, branch, working } from "./working.ts";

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

test("the agent saves its commits while it works, and what it did not commit is only its own", async (t) => {
  const place = await working(t);
  const { commit, inside, requestPreservation, changeOf, vanish, preserve, prepare } = place;
  expect(await requestPreservation("1")).toEqual({
    kind: "answered",
    text: "There is nothing new to save.",
  });
  await commit("c1");
  const c2 = await commit("c2");
  // The hooks and the settings of the agent do not count, nor where it is.
  await inside(`mkdir -p .git/hooks; printf '#!/bin/sh\\ntouch /tmp/never' > .git/hooks/reference-transaction
    chmod +x .git/hooks/reference-transaction; git config log.showSignature true
    git checkout --quiet --detach HEAD~2; echo later > code.txt`);
  const files = await inside("git status --porcelain; git rev-parse HEAD");
  const text = `Saved up to commit ${c2.slice(0, 7)}.`;
  expect(await requestPreservation("2")).toEqual({ kind: "answered", text });
  expect(await inside("git status --porcelain; git rev-parse HEAD")).toBe(files);

  vanish("S1");
  expect(await preserve()).toEqual({ kind: "loss-recorded" });
  expect(changeOf().occurrences[0]).toMatchObject({
    points: [{ commit: c2, isEmergency: false }],
    losses: [{ commits: [], isDataMissing: true }],
  });
  expect(await prepare({ attempt: 2, sandbox: "S2" })).toMatchObject({
    checkouts: [{ commit: c2 }],
    recovery: [{ code: "restored" }, { code: "data-missing" }],
  });
  expect(await inside("git branch --show-current", "S2")).toBe(branch);
  await place.expectSound();
});
