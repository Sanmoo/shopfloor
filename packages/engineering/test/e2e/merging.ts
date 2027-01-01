import { assert, type TestContext } from "vitest";
import { changesIn, pullRequestsIn } from "../../src/adapters/records.ts";
import { addPullRequest, type PullRequestState } from "../doubles/github.ts";
import { commitTo, git } from "../git.ts";
import { engineeringFor, w1 } from "./engineering.ts";

/** The Installation has the code of `acme/shop`. Each unit that opens has a pull request of its own, as if the Factory had published it. */
export async function merging(t: TestContext) {
  const place = await engineeringFor(t);
  const { publish, register, module, bring, database, clock, state } = place;
  const { path, a1 } = await publish("acme/shop", 777);
  await register(w1);
  module().start();
  assert("commit" in (await bring(w1)));
  const changes = changesIn(database, clock);
  const pullRequests = pullRequestsIn(database, clock);
  let opened = 0;
  return {
    ...place,
    path,
    a1,
    /** With two commits, in files of its own. W1 is already registered. */
    open: async (unit: string, slug = "42"): Promise<PullRequestState> => {
      if (unit !== w1) {
        await register(unit, slug);
        changes.update(unit, (current) => ({
          ...current,
          identity: changes.find(w1)!.identity,
        }));
      }
      const head = changes.find(unit)!.branch;
      const number = (opened += 1);
      const ref = `refs/heads/${head}`;
      await git(path, ["update-ref", ref, a1]);
      await commitTo(path, ref, "first", `${number}-a.txt`);
      const tip = await commitTo(path, ref, "second", `${number}-b.txt`);
      const one = addPullRequest(state.repositories[0]!, { head, number, node: `PR_${number}` });
      const url = `https://github.com/acme/shop/pull/${number}`;
      const { node } = one;
      const linked = { number, node, url, state: "open", readAt: null, merge: null } as const;
      pullRequests.save(unit, { tip, linked });
      return one;
    },
    ownOf: (unit: string) => pullRequests.find(unit)!.linked!,
  };
}
