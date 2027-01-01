import { rm } from "node:fs/promises";
import { worldOf as codeOf } from "@factory/engineering/test/doubles/github";
import type { Clock } from "@factory/shared/clock";
import { gitHubFake } from "@factory/shared/github-fake";
import { newWorld, worldOf as ticketsOf } from "@factory/steering/test/doubles/github";
import type { TestContext } from "vitest";
import type { repositoryIn } from "./definition-repository.ts";

/** One GitHub, with the target of `files`: each module sees its own part of it. The code that it has is the one of that repository. */
export async function gitHubWorld(
  t: TestContext,
  clock: Clock,
  { commit, git }: Awaited<ReturnType<typeof repositoryIn>>,
) {
  const tickets = newWorld();
  const shop = tickets.create("acme/shop", 1);
  const code = {
    repositories: [
      { number: 1, node: "R_1", name: "acme/shop", branches: { main: commit }, pullRequests: [] },
    ],
    isDown: false,
    fates: [],
  };
  const provider = gitHubFake({
    clock,
    worlds: { steering: ticketsOf(tickets, clock), engineering: codeOf(code) },
  });
  const path = await provider.repository("acme/shop");
  t.onTestFinished(() => rm(path, { recursive: true }));
  await git("push", "--quiet", path, "main");
  return {
    provider,
    /** Somebody opens an issue that already has the label. */
    open: (number: number) => tickets.open(shop, number, "ready-for-agent"),
  };
}
