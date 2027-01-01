import { assert, vi } from "vitest";
import {
  pullRequestActsContractTests,
  pullRequestActsStandIn,
} from "../../api-test/pull-request-acts.ts";
import type { PullRequestState } from "../doubles/github.ts";
import { mergeTo } from "../git.ts";
import { w1 } from "./engineering.ts";
import { merging } from "./merging.ts";

pullRequestActsContractTests("stand-in", async () => {
  const standIn = pullRequestActsStandIn();
  const unit = "u1";
  return {
    open: async () => standIn,
    unit,
    publish: async () => {},
    end: async () => void standIn.ended.add(unit),
    merge: async () => void standIn.last.add(unit),
    async shown(text) {
      assert.equal(standIn.kept.get(unit)?.text, text);
      return text;
    },
  };
});

pullRequestActsContractTests("real", async (t) => {
  const { open, path, clock, module, restart, provider } = await merging(t);
  let one: PullRequestState | undefined;
  /** A minute goes by at each try: the next cycle, and the next writing. */
  const until = async (check: () => void | Promise<void>) =>
    await vi.waitFor(
      async () => {
        await clock.advance(60_000);
        await check();
      },
      { timeout: 9_000, interval: 5 },
    );
  return {
    async open() {
      const again = await restart();
      again.start();
      return again.pullRequestActs;
    },
    unit: w1,
    publish: async () => void (one = await open(w1)),
    async end() {
      await module().workUnits.end({ unit: w1, endedAt: clock.now().toString() });
    },
    async merge() {
      const mergeCommit = await mergeTo(
        path,
        "refs/heads/main",
        `refs/heads/${one!.head}`,
        "merge",
      );
      Object.assign(one!, { state: "merged", mergeCommit });
      // No cycle reads the one of a unit that ended.
      const { units } = await module().pullRequestIntegration.read({ units: [w1] });
      assert.deepEqual(units, [{ unit: w1, integration: { kind: "integrated" } }]);
    },
    async shown(text) {
      await until(() => assert(one!.comments[0]?.body.includes(text)));
      assert.lengthOf(one!.comments, 1);
      assert.isEmpty(provider.problems);
      return one!.comments[0]!.body;
    },
  };
});
