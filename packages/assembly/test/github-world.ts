import { rm } from "node:fs/promises";
import {
  byName,
  type GitHubState,
  type PullRequestState,
  worldOf as codeOf,
} from "@factory/engineering/test/doubles/github";
import { branchesOf, commitOnly, mergeTo } from "@factory/engineering/test/doubles/git";
import type { Clock } from "@factory/shared/clock";
import { gitHubFake } from "@factory/shared/github-fake";
import { newWorld, worldOf as ticketsOf } from "@factory/steering/test/doubles/github";
import type { TestContext } from "vitest";

/** One GitHub, with the repository `name`: each module sees its own part of it, and `git` finds the code. */
export async function gitHubWorld(t: TestContext, clock: Clock, name: string) {
  const tickets = newWorld();
  const tracked = tickets.create(name, 1);
  const code: GitHubState = { repositories: [], isDown: false, fates: [], opened: [] };
  const provider = gitHubFake({
    clock,
    worlds: { steering: ticketsOf(tickets, clock), engineering: codeOf(code) },
  });
  const path = await provider.repository(name);
  t.onTestFinished(() => rm(path, { recursive: true }));
  await commitOnly(path, "refs/heads/main", {
    "price.txt": "10\n",
    ".factory/Dockerfile": "FROM debian:13\n",
  });
  code.repositories.push({
    number: 1,
    node: "R_1",
    name,
    // A branch arrives by `git`, and nobody tells it here.
    get branches() {
      return branchesOf(path);
    },
    pullRequests: [],
  });
  const { pullRequests } = byName(code, name)!;
  /** The issues that GitHub closes when it is merged. */
  const closedBy = ({ body }: PullRequestState) =>
    [...body.matchAll(/^Closes (\S+)#(\d+)$/gm)].flatMap(([, where, number]) =>
      where === name ? Number(number) : [],
    );
  function open(number: number, ...labels: string[]) {
    const issue = tickets.open(tracked, number, ...labels);
    // GitHub also shows in an issue who closes it, and Steering only has the issues.
    return Object.defineProperty(issue, "pullRequests", {
      get: () =>
        pullRequests
          .filter((one) => closedBy(one).includes(number))
          .map((one) => ({
            number: one.number,
            author: one.author,
            state: one.state.toUpperCase(),
          })),
    });
  }
  return {
    provider,
    /** Where the code is. */
    path,
    tickets,
    pullRequests,
    /** Somebody opens an issue, with these labels. */
    open,
    /** The one with this number, which somebody opens if it is not there. */
    issue: (number: number) =>
      tickets.issues.find((issue) => issue.number === number) ?? open(number),
    /** Somebody merges the pull request, and GitHub closes the issues that it says that it closes. */
    async merge(merged: PullRequestState) {
      if (merged.isDraft) throw new Error("GitHub does not merge a draft");
      const head = `refs/heads/${merged.head}`;
      merged.mergeCommit = await mergeTo(path, "refs/heads/main", head, "squash");
      merged.state = "merged";
      for (const issue of tickets.issues)
        if (closedBy(merged).includes(issue.number))
          Object.assign(issue, { isOpen: false, stateReason: "COMPLETED" });
    },
  };
}
